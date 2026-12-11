import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DraftNotFoundError, FieldOutsideImageError, TemplateNotFoundError } from '../shared/errors.js';
import { createRaster } from '../shared/raster.js';
import type { BoundingBox, TemplateField } from '../shared/schemas.js';
import { createTempDataDir } from '../test/testApp.js';
import { TemplateStore } from './templateStore.js';

const IMAGE_WIDTH = 400;
const IMAGE_HEIGHT = 300;
const SECOND_PAGE_HEIGHT = 500;

let dataDir: { dataDir: string; cleanUp: () => void };
let store: TemplateStore;

beforeEach(() => {
  dataDir = createTempDataDir();
  store = new TemplateStore(dataDir.dataDir);
});

afterEach(() => {
  dataDir.cleanUp();
});

const makeField = (
  key = 'full_name',
  { box = { x: 10, y: 10, width: 100, height: 40 }, pageIndex = 0 }: {
    box?: BoundingBox;
    pageIndex?: number;
  } = {},
): TemplateField => ({
  id: `id-${key}`,
  key,
  label: '姓名 Full Name',
  fieldType: 'text',
  pageIndex,
  box,
  options: [],
});

const makeChoiceField = (optionBox: BoundingBox): TemplateField => ({
  id: 'id-account-type',
  key: 'account_type',
  label: 'Account Type',
  fieldType: 'choice',
  pageIndex: 0,
  box: { x: 10, y: 10, width: 40, height: 40 },
  options: [{ id: 'personal', label: 'Personal', box: optionBox }],
});

const blankPage = (height = IMAGE_HEIGHT) => createRaster(IMAGE_WIDTH, height, 3, 255);

const saveDraft = () => store.saveDraftImages([blankPage()]);

const saveTwoPageDraft = () => store.saveDraftImages([blankPage(), blankPage(SECOND_PAGE_HEIGHT)]);

describe('TemplateStore.create', () => {
  it('creates a template from a draft and moves its image', async () => {
    const draftId = await saveDraft();

    const template = await store.create({ name: 'Enrolment', draftId, fields: [makeField()] });

    expect(template.pages).toEqual([{ imageWidth: IMAGE_WIDTH, imageHeight: IMAGE_HEIGHT }]);
    expect(await store.get(template.id)).toEqual(template);
    const pages = await store.loadBlankPages(template);
    expect(pages.map((page) => [page.height, page.width, page.channels])).toEqual([
      [IMAGE_HEIGHT, IMAGE_WIDTH, 3],
    ]);
    expect(() => store.draftImagePath(draftId, 0)).toThrow(DraftNotFoundError);
  });

  it('creates a template with every page of the draft', async () => {
    const draftId = await saveTwoPageDraft();
    const fieldOnSecondPage = makeField('full_name', {
      box: { x: 10, y: 400, width: 100, height: 40 },
      pageIndex: 1,
    });

    const fields = [fieldOnSecondPage];

    const template = await store.create({ name: 'Two pages', draftId, fields });

    const heights = template.pages.map((page) => page.imageHeight);
    expect(heights).toEqual([IMAGE_HEIGHT, SECOND_PAGE_HEIGHT]);
    expect(await store.loadBlankPages(template)).toHaveLength(2);
    expect(() => store.imagePath(template.id, 1)).not.toThrow();
    expect(() => store.draftImagePath(draftId, 1)).toThrow(DraftNotFoundError);
  });

  it('saves a choice field with its options', async () => {
    const choice = makeChoiceField({ x: 10, y: 10, width: 30, height: 30 });

    const draftId = await saveDraft();

    const template = await store.create({ name: 'Choices', draftId, fields: [choice] });

    expect((await store.get(template.id)).fields[0]?.options).toEqual(choice.options);
  });

  it('rejects a choice option outside the form image', async () => {
    const choice = makeChoiceField({ x: 390, y: 10, width: 30, height: 30 });

    await expect(
      store.create({ name: 'Bad', draftId: await saveDraft(), fields: [choice] }),
    ).rejects.toThrow(FieldOutsideImageError);
  });

  it('rejects a field outside the form image', async () => {
    const outside = makeField('full_name', { box: { x: 350, y: 10, width: 100, height: 40 } });

    await expect(
      store.create({ name: 'Bad', draftId: await saveDraft(), fields: [outside] }),
    ).rejects.toThrow(FieldOutsideImageError);
  });

  it.each([
    ['on a page that does not exist', makeField('full_name', { pageIndex: 2 })],
    [
      'below the end of a shorter page',
      makeField('full_name', { box: { x: 10, y: 400, width: 100, height: 40 }, pageIndex: 0 }),
    ],
  ])('rejects a field %s', async (_description, field) => {
    await expect(
      store.create({ name: 'Bad', draftId: await saveTwoPageDraft(), fields: [field] }),
    ).rejects.toThrow(FieldOutsideImageError);
  });

  it('reports an unreadable draft image as not found', async () => {
    const draftId = await saveDraft();
    writeFileSync(store.draftImagePath(draftId, 0), 'not a png');

    await expect(store.create({ name: 'Corrupt', draftId, fields: [] })).rejects.toThrow(
      DraftNotFoundError,
    );
  });
});

describe('TemplateStore.update', () => {
  it('updates the name and fields', async () => {
    const draftId = await saveDraft();
    const template = await store.create({ name: 'Old', draftId, fields: [makeField()] });

    const updated = await store.update(template.id, { name: 'New', fields: [makeField('phone')] });

    expect(updated.name).toBe('New');
    expect((await store.get(template.id)).fields.map((field) => field.key)).toEqual(['phone']);
    expect(updated.updatedAt >= template.updatedAt).toBe(true);
    expect(updated.createdAt).toBe(template.createdAt);
  });

  it('saves the template’s own formats, and none when they are left out', async () => {
    const accountNo = { id: 'account-no', name: 'Account number', kind: 'digits' } as const;
    const template = await store.create({
      name: 'Old',
      draftId: await saveDraft(),
      formats: [accountNo],
      fields: [{ ...makeField(), format: { kind: 'form', formFormatId: accountNo.id } }],
    });
    expect((await store.get(template.id)).formats).toEqual([accountNo]);

    await store.update(template.id, { name: 'New', fields: [makeField()] });

    expect((await store.get(template.id)).formats).toEqual([]);
  });

  it('reads a template saved with the old field formats in the new shape', async () => {
    const template = await store.create({
      name: 'Old',
      draftId: await saveDraft(),
      fields: [makeField()],
    });
    const oldTemplate = {
      id: template.id,
      name: template.name,
      pages: template.pages,
      fields: [{ ...makeField(), format: { kind: 'digits', minLength: 8 } }],
      createdAt: template.createdAt,
      updatedAt: template.updatedAt,
    };
    writeFileSync(
      join(dataDir.dataDir, 'templates', `${template.id}.json`),
      JSON.stringify(oldTemplate),
    );

    const read = await store.get(template.id);

    expect(read.formats).toEqual([
      { id: 'legacy-digits-8-any', name: 'Digits 8-any', kind: 'digits', minLength: 8 },
    ]);
    expect(read.fields[0]?.format).toEqual({ kind: 'form', formFormatId: 'legacy-digits-8-any' });
  });

  it('rejects a field moved to a missing page', async () => {
    const template = await store.create({ name: 'Old', draftId: await saveDraft(), fields: [] });

    await expect(
      store.update(template.id, {
        name: 'Old',
        fields: [makeField('full_name', { pageIndex: 1 })],
      }),
    ).rejects.toThrow(FieldOutsideImageError);
  });
});

describe('TemplateStore listing and deleting', () => {
  it('lists summaries newest first', async () => {
    const first = await store.create({ name: 'First', draftId: await saveDraft(), fields: [] });
    const secondDraftId = await saveDraft();
    const second = await store.create({
      name: 'Second',
      draftId: secondDraftId,
      fields: [makeField()],
    });

    const summaries = await store.listSummaries();

    expect(summaries.map((summary) => summary.id)).toEqual([second.id, first.id]);
    expect(summaries[0]?.fieldCount).toBe(1);
  });

  it('deletes a template and every page image', async () => {
    const draftId = await saveTwoPageDraft();
    const template = await store.create({ name: 'Gone', draftId, fields: [] });

    await store.delete(template.id);

    await expect(store.get(template.id)).rejects.toThrow(TemplateNotFoundError);
    for (const pageIndex of [0, 1]) {
      expect(() => store.imagePath(template.id, pageIndex)).toThrow(TemplateNotFoundError);
    }
    await expect(store.delete(template.id)).rejects.toThrow(TemplateNotFoundError);
  });

  it.each(['../secrets', 'ABC', '0'.repeat(31)])('rejects the unsafe id %s', async (unsafeId) => {
    await expect(store.get(unsafeId)).rejects.toThrow(TemplateNotFoundError);
    expect(() => store.draftImagePath(unsafeId, 0)).toThrow(DraftNotFoundError);
  });

  it('reports an unreadable template image as not found', async () => {
    const draftId = await saveDraft();
    const template = await store.create({ name: 'Corrupt', draftId, fields: [] });
    writeFileSync(store.imagePath(template.id, 0), 'not a png');

    await expect(store.loadBlankPages(template)).rejects.toThrow(TemplateNotFoundError);
  });
});
