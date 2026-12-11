import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inProcessFieldAligner } from '../src/fields/fieldAlignmentPool.js';
import { loadPageImages } from '../src/pages/page.js';
import type { Raster } from '../src/shared/raster.js';
import type { FieldType, Template } from '../src/shared/schemas.js';
import { buildTemplateDraft } from '../src/flows/formProcessing.js';
import { TemplateStore } from '../src/templates/templateStore.js';
import { createFakeCropReader, createFakeFieldDetector } from '../src/test/fakes.js';
import { encodeImage, makeBlankForm, writeOnForm } from '../src/test/forms.js';
import { createTempDataDir, nameSlot } from '../src/test/testApp.js';
import {
  GOLDEN_MANIFEST_FILE,
  GOLDEN_ROWS_FILE,
  GoldenSetFolderNotEmptyError,
  cutGoldenCase,
  writeGoldenSet,
  type GoldenCase,
} from './goldenSet.js';
import { InvalidReadingCaseError, type ReadingCase } from './readingSet.js';

const SCAN_FILE_NAME = 'scan.png';

let dataDir: { dataDir: string; cleanUp: () => void };
let store: TemplateStore;

beforeEach(() => {
  dataDir = createTempDataDir();
  store = new TemplateStore(dataDir.dataDir);
});

afterEach(() => {
  dataDir.cleanUp();
});

const createNameTemplate = async (fieldType: FieldType = 'text'): Promise<Template> => {
  const draft = await buildTemplateDraft([makeBlankForm()], {
    detector: createFakeFieldDetector([nameSlot()]),
    printedTextReader: createFakeCropReader({
      name: 'fake-printed-text',
      text: '',
      confidence: 1,
    }),
    store,
  });
  const fields = draft.fields.map((field) => ({ ...field, fieldType }));
  return store.create({ name: 'Form', draftId: draft.draftId, fields });
};

const writeScan = async ({ isFilledIn }: { isFilledIn: boolean }): Promise<string> => {
  const scanPath = join(dataDir.dataDir, SCAN_FILE_NAME);
  const page = isFilledIn ? writeOnForm(makeBlankForm(), 'Chan') : makeBlankForm();
  writeFileSync(scanPath, await encodeImage(page));
  return scanPath;
};

const readingCaseFor = (
  template: Template,
  scanPath: string,
  expectedValues: Record<string, string>,
): ReadingCase => ({
  name: 'first',
  templateId: template.id,
  scanPath,
  expectedValues,
});

const cut = (
  readingCase: ReadingCase,
  { shouldKeepLines = false }: { shouldKeepLines?: boolean } = {},
): Promise<GoldenCase> =>
  cutGoldenCase(readingCase, {
    store,
    fieldReadConcurrency: 1,
    fieldAligner: inProcessFieldAligner,
    shouldKeepLines,
  });

const DARK_LEVEL = 128;

const countDarkPixels = (crop: Raster): number =>
  crop.data.filter((value) => value < DARK_LEVEL).length;

const goldenCaseWithOneCrop = async (): Promise<GoldenCase> => {
  const template = await createNameTemplate();
  const scanPath = await writeScan({ isFilledIn: true });
  return cut(readingCaseFor(template, scanPath, { name: 'Chan' }));
};

describe('cutGoldenCase', () => {
  it('keeps the crop the reader is given, labelled with the checked value', async () => {
    const template = await createNameTemplate();
    const scanPath = await writeScan({ isFilledIn: true });

    const goldenCase = await cut(readingCaseFor(template, scanPath, { name: 'Chan' }));

    expect(goldenCase).toMatchObject({
      caseName: 'first',
      templateName: 'Form',
      scanSha256: createHash('sha256').update(readFileSync(scanPath)).digest('hex'),
      isLinesKept: false,
      skipped: [],
    });
    expect(goldenCase.crops).toEqual([
      expect.objectContaining({
        key: 'name',
        fieldType: 'text',
        label: 'Chan',
      }),
    ]);
    expect(goldenCase.crops[0]?.crop.width).toBeGreaterThan(0);
  });

  it('keeps the crop with its lines left in, cut to the writing, when asked to', async () => {
    const template = await createNameTemplate();
    const scanPath = await writeScan({ isFilledIn: true });
    const readingCase = readingCaseFor(template, scanPath, { name: 'Chan' });

    const erasedCase = await cut(readingCase);
    const linesKeptCase = await cut(readingCase, { shouldKeepLines: true });

    const [erased] = erasedCase.crops;
    const [linesKept] = linesKeptCase.crops;
    if (erased === undefined || linesKept === undefined) {
      throw new Error('A crop is missing');
    }
    expect(linesKeptCase.isLinesKept).toBe(true);
    expect(linesKept.crop.width).toBeLessThan(erased.crop.width);
    expect(countDarkPixels(linesKept.crop)).toBeGreaterThan(0);
  });

  it('skips a field the answer file says was left blank', async () => {
    const template = await createNameTemplate();
    const scanPath = await writeScan({ isFilledIn: true });

    const goldenCase = await cut(readingCaseFor(template, scanPath, { name: '' }));

    expect(goldenCase.crops).toEqual([]);
    expect(goldenCase.skipped).toEqual([{ key: 'name', reason: 'left blank' }]);
  });

  it('skips a field the app found no writing in', async () => {
    const template = await createNameTemplate();
    const scanPath = await writeScan({ isFilledIn: false });

    const readingCase = readingCaseFor(template, scanPath, { name: 'Chan' });

    for (const shouldKeepLines of [false, true]) {
      const goldenCase = await cut(readingCase, { shouldKeepLines });
      expect(goldenCase.skipped).toEqual([{ key: 'name', reason: 'app found no writing' }]);
    }
  });

  it('skips a field that is not read as writing', async () => {
    const template = await createNameTemplate('signature');
    const scanPath = await writeScan({ isFilledIn: true });

    const goldenCase = await cut(readingCaseFor(template, scanPath, { name: 'Chan' }));

    expect(goldenCase.skipped).toEqual([{ key: 'name', reason: 'not a written field' }]);
  });

  it('refuses an answer for a field the template does not have', async () => {
    const template = await createNameTemplate();
    const scanPath = await writeScan({ isFilledIn: true });

    await expect(cut(readingCaseFor(template, scanPath, { bankNo: '024' }))).rejects.toThrow(
      InvalidReadingCaseError,
    );
  });
});

describe('writeGoldenSet', () => {
  it('writes each crop as a PNG with one row naming its label, form and scan', async () => {
    const goldenCase = await goldenCaseWithOneCrop();
    const outDir = join(dataDir.dataDir, 'golden');

    const cropCount = await writeGoldenSet(outDir, {
      version: 'v1',
      cases: [goldenCase],
    });

    expect(cropCount).toBe(1);
    const rows = readFileSync(join(outDir, GOLDEN_ROWS_FILE), 'utf-8')
      .trim()
      .split('\n')
      .map((line): unknown => JSON.parse(line));
    expect(rows).toEqual([
      {
        image: 'crops/first/name.png',
        label: 'Chan',
        form: 'Form',
        key: 'name',
        fieldType: 'text',
        case: 'first',
        source: 'scan',
        scanSha256: goldenCase.scanSha256,
        linesKept: false,
      },
    ]);
    const [page] = await loadPageImages(readFileSync(join(outDir, 'crops/first/name.png')));
    expect(page?.width).toBe(goldenCase.crops[0]?.crop.width);
  });

  it('records the version, every scan and what was skipped in the manifest', async () => {
    const goldenCase = await goldenCaseWithOneCrop();
    const skippedCase: GoldenCase = {
      ...goldenCase,
      caseName: 'second',
      crops: [],
      skipped: [{ key: 'name', reason: 'left blank' }],
    };
    const outDir = join(dataDir.dataDir, 'golden');

    await writeGoldenSet(outDir, {
      version: 'v1',
      cases: [goldenCase, skippedCase],
    });

    const manifest: unknown = JSON.parse(readFileSync(join(outDir, GOLDEN_MANIFEST_FILE), 'utf-8'));
    expect(manifest).toEqual({
      version: 'v1',
      createdAt: expect.any(String),
      source: 'scan',
      cropCount: 1,
      cases: [
        {
          name: 'first',
          templateName: 'Form',
          scanSha256: goldenCase.scanSha256,
          linesKept: false,
          skipped: [],
        },
        {
          name: 'second',
          templateName: 'Form',
          scanSha256: goldenCase.scanSha256,
          linesKept: false,
          skipped: [{ key: 'name', reason: 'left blank' }],
        },
      ],
    });
  });

  it('refuses a folder that already has files, so a golden set is never changed', async () => {
    const outDir = join(dataDir.dataDir, 'golden');
    mkdirSync(outDir);
    writeFileSync(join(outDir, GOLDEN_ROWS_FILE), '', 'utf-8');

    await expect(writeGoldenSet(outDir, { version: 'v2', cases: [] })).rejects.toThrow(
      GoldenSetFolderNotEmptyError,
    );
  });

  it('writes into an empty folder that already exists', async () => {
    const outDir = join(dataDir.dataDir, 'golden');
    mkdirSync(outDir);

    await writeGoldenSet(outDir, { version: 'v1', cases: [] });

    expect(existsSync(join(outDir, GOLDEN_MANIFEST_FILE))).toBe(true);
  });
});
