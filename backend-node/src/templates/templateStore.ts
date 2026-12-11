import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import dayjs from 'dayjs';
import sharp from 'sharp';
import {
  DraftNotFoundError,
  FieldOutsideImageError,
  TemplateNotFoundError,
} from '../shared/errors.js';
import { decodeImage, encodePng, isBoxWithin } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';
import {
  templateSchema,
  type PageSize,
  type Template,
  type TemplateCreate,
  type TemplateField,
  type TemplateSummary,
  type TemplateUpdate,
} from '../shared/schemas.js';
import { sortedBy } from '../shared/ordering.js';
import { upgradeLegacyFormats } from '../formats/legacyFormats.js';

const STORED_ID_PATTERN = /^[0-9a-f]{32}$/;
const TEMPLATE_FILE_SUFFIX = '.json';
const JSON_INDENT = 2;

const createStoredId = (): string => randomUUID().replaceAll('-', '');

const nowAsTimestamp = (): string => dayjs().toISOString();

const ensureValidTemplateId = (templateId: string): void => {
  if (!STORED_ID_PATTERN.test(templateId)) {
    throw new TemplateNotFoundError();
  }
};

const isOnItsPage = (field: TemplateField, pages: PageSize[]): boolean => {
  const page = pages[field.pageIndex];
  if (page === undefined) {
    return false;
  }
  const boxes = [field.box, ...field.options.map((option) => option.box)];
  return boxes.every((box) => isBoxWithin(box, page.imageWidth, page.imageHeight));
};

const ensureFieldsWithin = (fields: TemplateField[], pages: PageSize[]): void => {
  const outside = fields.find((field) => !isOnItsPage(field, pages));
  if (outside !== undefined) {
    throw new FieldOutsideImageError(outside.key);
  }
};

const readPageSize = async (path: string): Promise<PageSize> => {
  try {
    const { width, height } = await sharp(path).metadata();
    return { imageWidth: width, imageHeight: height };
  } catch {
    throw new DraftNotFoundError();
  }
};

const parseTemplate = (content: string): Template =>
  templateSchema.parse(upgradeLegacyFormats(JSON.parse(content)));

/** Keeps templates as JSON + one blank-form PNG per page. Filled-in scans are never stored. */
export class TemplateStore {
  private readonly templatesDir: string;
  private readonly draftsDir: string;

  constructor(dataDir: string) {
    this.templatesDir = join(dataDir, 'templates');
    this.draftsDir = join(dataDir, 'drafts');
    mkdirSync(this.templatesDir, { recursive: true });
    mkdirSync(this.draftsDir, { recursive: true });
  }

  async saveDraftImages(pageImages: Raster[]): Promise<string> {
    const draftId = createStoredId();
    for (const [pageIndex, image] of pageImages.entries()) {
      await writeFile(this.draftPagePath(draftId, pageIndex), await encodePng(image));
    }
    return draftId;
  }

  draftImagePath(draftId: string, pageIndex: number): string {
    const path = this.draftPagePath(draftId, pageIndex);
    if (!STORED_ID_PATTERN.test(draftId) || !existsSync(path)) {
      throw new DraftNotFoundError();
    }
    return path;
  }

  async create(request: TemplateCreate): Promise<Template> {
    const draftPaths = this.draftPagePaths(request.draftId);
    const pages: PageSize[] = [];
    for (const path of draftPaths) {
      pages.push(await readPageSize(path));
    }
    ensureFieldsWithin(request.fields, pages);
    const now = nowAsTimestamp();
    const template: Template = {
      id: createStoredId(),
      name: request.name,
      pages,
      formats: request.formats ?? [],
      fields: request.fields,
      createdAt: now,
      updatedAt: now,
    };
    for (const [pageIndex, draftPath] of draftPaths.entries()) {
      await rename(draftPath, this.storedImagePath(template.id, pageIndex));
    }
    await this.write(template);
    return template;
  }

  async update(templateId: string, request: TemplateUpdate): Promise<Template> {
    const existing = await this.get(templateId);
    ensureFieldsWithin(request.fields, existing.pages);
    const updated: Template = {
      ...existing,
      name: request.name,
      formats: request.formats ?? [],
      fields: request.fields,
      updatedAt: nowAsTimestamp(),
    };
    await this.write(updated);
    return updated;
  }

  async get(templateId: string): Promise<Template> {
    const path = this.jsonPath(templateId);
    if (!existsSync(path)) {
      throw new TemplateNotFoundError();
    }
    return parseTemplate(await readFile(path, 'utf-8'));
  }

  async listSummaries(): Promise<TemplateSummary[]> {
    const fileNames = await readdir(this.templatesDir);
    const templates: Template[] = [];
    for (const fileName of fileNames.filter((name) => name.endsWith(TEMPLATE_FILE_SUFFIX))) {
      templates.push(parseTemplate(await readFile(join(this.templatesDir, fileName), 'utf-8')));
    }
    const newestFirst = sortedBy(templates, (template) => -dayjs(template.updatedAt).valueOf());
    return newestFirst.map((template) => ({
      id: template.id,
      name: template.name,
      fieldCount: template.fields.length,
      updatedAt: template.updatedAt,
    }));
  }

  async delete(templateId: string): Promise<void> {
    const template = await this.get(templateId);
    await rm(this.jsonPath(templateId));
    for (const pageIndex of template.pages.keys()) {
      await rm(this.storedImagePath(templateId, pageIndex), { force: true });
    }
  }

  imagePath(templateId: string, pageIndex: number): string {
    const path = this.storedImagePath(templateId, pageIndex);
    if (!existsSync(path)) {
      throw new TemplateNotFoundError();
    }
    return path;
  }

  async loadBlankPages(template: Template): Promise<Raster[]> {
    const pages: Raster[] = [];
    for (const pageIndex of template.pages.keys()) {
      pages.push(await this.loadImage(template.id, pageIndex));
    }
    return pages;
  }

  private async loadImage(templateId: string, pageIndex: number): Promise<Raster> {
    const image = await decodeImage(await readFile(this.imagePath(templateId, pageIndex)));
    if (image === null) {
      throw new TemplateNotFoundError();
    }
    return image;
  }

  private draftPagePaths(draftId: string): string[] {
    const paths = [this.draftImagePath(draftId, 0)];
    while (existsSync(this.draftPagePath(draftId, paths.length))) {
      paths.push(this.draftPagePath(draftId, paths.length));
    }
    return paths;
  }

  private async write(template: Template): Promise<void> {
    const content = JSON.stringify(template, null, JSON_INDENT);
    await writeFile(this.jsonPath(template.id), content, 'utf-8');
  }

  private jsonPath(templateId: string): string {
    ensureValidTemplateId(templateId);
    return join(this.templatesDir, `${templateId}${TEMPLATE_FILE_SUFFIX}`);
  }

  private storedImagePath(templateId: string, pageIndex: number): string {
    ensureValidTemplateId(templateId);
    return join(this.templatesDir, `${templateId}-${pageIndex}.png`);
  }

  private draftPagePath(draftId: string, pageIndex: number): string {
    return join(this.draftsDir, `${draftId}-${pageIndex}.png`);
  }
}
