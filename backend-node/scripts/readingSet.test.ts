import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inProcessFieldAligner } from '../src/fields/fieldAlignmentPool.js';
import { buildTemplateDraft } from '../src/flows/formProcessing.js';
import { TemplateStore } from '../src/templates/templateStore.js';
import type { Template } from '../src/shared/schemas.js';
import {
  createFakeCropReader,
  createFakeFieldDetector,
  createFakeFieldReader,
} from '../src/test/fakes.js';
import { encodeImage, makeBlankForm, writeOnForm } from '../src/test/forms.js';
import { createTempDataDir, nameSlot } from '../src/test/testApp.js';
import {
  InvalidReadingCaseError,
  NoReadingCasesError,
  loadReadingCases,
  scoreReadingCase,
} from './readingSet.js';

const SCAN_FILE_NAME = 'scan.png';

let dataDir: { dataDir: string; cleanUp: () => void };
let readingSetDir: string;

beforeEach(() => {
  dataDir = createTempDataDir();
  readingSetDir = join(dataDir.dataDir, 'reading-set');
  mkdirSync(readingSetDir);
});

afterEach(() => {
  dataDir.cleanUp();
});

const writeAnswerFile = (caseName: string, answers: unknown): void => {
  writeFileSync(join(readingSetDir, `${caseName}.json`), JSON.stringify(answers), 'utf-8');
};

const writeScan = async (): Promise<void> => {
  writeFileSync(join(readingSetDir, SCAN_FILE_NAME), await encodeImage(writeOnForm(makeBlankForm(), 'Chan')));
};

const answersFor = (templateId: string, values: Record<string, string>) => ({
  templateId,
  scanFile: SCAN_FILE_NAME,
  values,
});

const createNameTemplate = async (store: TemplateStore): Promise<Template> => {
  const draft = await buildTemplateDraft([makeBlankForm()], {
    detector: createFakeFieldDetector([nameSlot()]),
    printedTextReader: createFakeCropReader({ name: 'fake-printed-text', text: '', confidence: 1 }),
    store,
  });
  return store.create({ name: 'Form', draftId: draft.draftId, fields: draft.fields });
};

describe('loadReadingCases', () => {
  it('loads every answer file by name, with the scan path next to it', async () => {
    await writeScan();
    writeAnswerFile('second', answersFor('template-1', { name: 'Lee' }));
    writeAnswerFile('first', answersFor('template-1', { name: 'Chan' }));

    const cases = loadReadingCases(readingSetDir);

    expect(cases).toEqual([
      {
        name: 'first',
        templateId: 'template-1',
        scanPath: join(readingSetDir, SCAN_FILE_NAME),
        expectedValues: { name: 'Chan' },
      },
      expect.objectContaining({ name: 'second' }),
    ]);
  });

  it('loads only the cases asked for', async () => {
    await writeScan();
    writeAnswerFile('first', answersFor('template-1', {}));
    writeAnswerFile('second', answersFor('template-1', {}));

    const cases = loadReadingCases(readingSetDir, ['second']);

    expect(cases.map((readingCase) => readingCase.name)).toEqual(['second']);
  });

  it('refuses a folder without answer files', () => {
    expect(() => loadReadingCases(readingSetDir)).toThrow(NoReadingCasesError);
  });

  it('refuses a folder that does not exist', () => {
    expect(() => loadReadingCases(join(readingSetDir, 'missing'))).toThrow(NoReadingCasesError);
  });

  it('refuses when no case has the name asked for', async () => {
    await writeScan();
    writeAnswerFile('first', answersFor('template-1', {}));

    expect(() => loadReadingCases(readingSetDir, ['other'])).toThrow(NoReadingCasesError);
  });

  it('names the answer file when it is missing a setting', () => {
    writeAnswerFile('broken', { scanFile: SCAN_FILE_NAME, values: {} });

    expect(() => loadReadingCases(readingSetDir)).toThrow(/broken\.json.*templateId/s);
  });

  it('refuses an answer file whose scan is missing', () => {
    writeAnswerFile('first', answersFor('template-1', {}));

    expect(() => loadReadingCases(readingSetDir)).toThrow(/scan not found/);
  });
});

describe('scoreReadingCase', () => {
  it('extracts the scan and scores each listed field against its answer', async () => {
    const store = new TemplateStore(dataDir.dataDir);
    const template = await createNameTemplate(store);
    await writeScan();
    writeAnswerFile('first', answersFor(template.id, { name: 'Chan' }));
    const [readingCase] = loadReadingCases(readingSetDir);
    if (readingCase === undefined) {
      throw new Error('The answer file was not loaded');
    }

    const caseScore = await scoreReadingCase(readingCase, {
      store,
      reader: createFakeFieldReader({ value: 'Chen', durationMs: 700 }),
      fieldReadConcurrency: 1,
        fieldAligner: inProcessFieldAligner,
    });

    expect(caseScore).toMatchObject({ caseName: 'first', templateName: 'Form' });
    expect(caseScore.fieldScores).toEqual([
      expect.objectContaining({
        key: 'name',
        expected: 'Chan',
        actual: 'Chen',
        isExact: false,
        isConfirmedWrong: true,
        readDurationMs: 700,
      }),
    ]);
  });

  it('refuses an answer for a field the template does not have', async () => {
    const store = new TemplateStore(dataDir.dataDir);
    const template = await createNameTemplate(store);
    await writeScan();
    writeAnswerFile('first', answersFor(template.id, { bankNo: '024' }));
    const [readingCase] = loadReadingCases(readingSetDir);
    if (readingCase === undefined) {
      throw new Error('The answer file was not loaded');
    }

    await expect(
      scoreReadingCase(readingCase, {
        store,
        reader: createFakeFieldReader(),
        fieldReadConcurrency: 1,
        fieldAligner: inProcessFieldAligner,
      }),
    ).rejects.toThrow(InvalidReadingCaseError);
  });
});
