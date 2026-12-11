import { readFileSync } from 'node:fs';
import dayjs from 'dayjs';
import { MissingFormPagesError } from '../shared/errors.js';
import { measureTiltDegrees } from '../pages/deskew.js';
import { countWrittenInk } from '../fields/ink.js';
import { rightEdge } from '../shared/boundingBox.js';
import {
  createWorkerFieldAligner,
  inProcessFieldAligner,
  type FieldAligner,
} from '../fields/fieldAlignmentPool.js';
import { decodeImage, enclosingBox } from '../pages/page.js';
import { sliceRaster, type Raster } from '../shared/raster.js';
import type { FieldReading, FieldValueReader } from '../reading/types.js';
import type {
  BoundingBox,
  ExtractedField,
  ExtractionStep,
  FieldFormat,
  FieldType,
  FormFormat,
  Template,
  TemplateField,
  WritingLines,
} from '../shared/schemas.js';
import {
  createFakeBoxClassifier,
  createFakeCropReader,
  createFakeFieldDetector,
  createFakeFieldReader,
  FAKE_WRITTEN_BOX_CHECK,
} from '../test/fakes.js';
import { commonFormat, dateWindowFormat, digitsFormat, patternFormat } from '../test/formats.js';
import {
  NAME_ANSWER_BOX,
  NAME_LABEL_BOX,
  NAME_UNDERLINE_LEFT,
  NAME_UNDERLINE_RIGHT,
  NAME_UNDERLINE_Y,
  WHITE_LEVEL,
  addPageMarks,
  drawLine,
  drawOn,
  drawRectangle,
  drawText,
  makeBlankForm,
  rotatePage,
  shiftPage,
  whitePage,
  writeOnForm,
} from '../test/forms.js';
import { createTempDataDir, nameSlot } from '../test/testApp.js';
import { createDetectedSlot, type DetectedSlot } from '../templates/fieldDetection.js';
import {
  buildTemplateDraft,
  extractFormValues,
  prepareExtraction,
  type ExtractionSources,
} from './formProcessing.js';
import { TemplateStore } from '../templates/templateStore.js';

const UNWRITTEN_END_WIDTH_PX = 200;
// A ruled line halfway down the name answer box, making room for two lines of writing.
const SECOND_LINE_RULE_Y = 203;
const FIELD_CROP_MARGIN_PX = 8;
const SCAN_TILT_DEGREES = 3;
const MAX_TILT_LEFT_DEGREES = 0.1;
// The rows around the name field, moved as a bent page moves one part of the form.
const BENT_ROWS = { top: 140, bottom: 300 };
const BENT_ROWS_SHIFT: [number, number] = [9, -7];

const createPrintedTextReader = (text = '') =>
  createFakeCropReader({ name: 'fake-printed-text', text, confidence: 1 });

let dataDir: { dataDir: string; cleanUp: () => void };
let store: TemplateStore;

beforeEach(() => {
  dataDir = createTempDataDir();
  store = new TemplateStore(dataDir.dataDir);
});

afterEach(() => {
  dataDir.cleanUp();
});

type TemplateOptions = {
  keepField?: (field: TemplateField) => boolean;
  fieldType?: FieldType;
  format?: FieldFormat;
  formats?: FormFormat[];
  slot?: DetectedSlot;
};

const createTemplateFrom = async (
  pages: Raster[],
  { keepField = () => true, fieldType, format, formats, slot = nameSlot() }: TemplateOptions = {},
): Promise<Template> => {
  const draft = await buildTemplateDraft(pages, {
    detector: createFakeFieldDetector([slot]),
    printedTextReader: createPrintedTextReader(),
    store,
  });
  const fields = draft.fields.filter(keepField).map((field) => ({
    ...field,
    fieldType: fieldType ?? field.fieldType,
    format,
  }));
  return store.create({ name: 'Form', draftId: draft.draftId, formats, fields });
};

const extract = async (
  scannedPages: Raster[],
  template: Template,
  reader = createFakeFieldReader(),
) =>
  extractFormValues(scannedPages, {
    template,
    blankPages: await store.loadBlankPages(template),
    reader,
  });

const decodeDataUrl = async (dataUrl: string): Promise<Raster> => {
  const [, base64 = ''] = dataUrl.split(',');
  const image = await decodeImage(Buffer.from(base64, 'base64'));
  if (image === null) {
    throw new Error('The data URL is not an image');
  }
  return image;
};

const shiftRows = (page: Raster, rows: { top: number; bottom: number }): Raster => {
  const shifted = shiftPage(page, BENT_ROWS_SHIFT);
  const data = page.data.slice();
  const rowLength = page.width * page.channels;
  data.set(
    shifted.data.subarray(rows.top * rowLength, rows.bottom * rowLength),
    rows.top * rowLength,
  );
  return { ...page, data };
};

const COMB_CELL_WIDTH_PX = 38;
const COMB_TICK_HEIGHT_PX = 25;

/** Ticks rising from the name underline, one per character cell. */
const addCombTicks = (page: Raster): Raster =>
  drawOn(page, (canvas) => {
    const tickTop = NAME_UNDERLINE_Y - COMB_TICK_HEIGHT_PX;
    for (
      let tickX = NAME_UNDERLINE_LEFT + COMB_CELL_WIDTH_PX;
      tickX < NAME_UNDERLINE_RIGHT;
      tickX += COMB_CELL_WIDTH_PX
    ) {
      drawLine(canvas, [tickX, tickTop], [tickX, NAME_UNDERLINE_Y], { thickness: 3 });
    }
  });

const isAllWhite = (image: Raster): boolean => image.data.every((value) => value === WHITE_LEVEL);

const lastPartOf = (crop: Raster): Raster =>
  sliceRaster(
    crop,
    { top: 0, bottom: crop.height },
    { left: -UNWRITTEN_END_WIDTH_PX, right: crop.width },
  );

describe('buildTemplateDraft', () => {
  it('contains the detected fields and saves the image', async () => {
    const blankForm = makeBlankForm();

    const draft = await buildTemplateDraft([blankForm], {
      detector: createFakeFieldDetector([nameSlot()]),
      printedTextReader: createPrintedTextReader(),
      store,
    });

    expect(draft.fields.map((field) => field.key)).toEqual(['name']);
    expect(draft.pages).toEqual([{ imageWidth: blankForm.width, imageHeight: blankForm.height }]);
    expect(() => store.draftImagePath(draft.draftId, 0)).not.toThrow();
  });

  it('saves a tilted blank form level, so fields are found on a level page', async () => {
    const tiltedForm = rotatePage(makeBlankForm(), {
      angleDegrees: SCAN_TILT_DEGREES,
      scale: 1,
    });

    const draft = await buildTemplateDraft([tiltedForm], {
      detector: createFakeFieldDetector([nameSlot()]),
      printedTextReader: createPrintedTextReader(),
      store,
    });

    const savedPage = await decodeImage(readFileSync(store.draftImagePath(draft.draftId, 0)));
    if (savedPage === null) {
      throw new Error('The saved draft page is not an image');
    }
    expect(Math.abs(measureTiltDegrees(savedPage))).toBeLessThan(MAX_TILT_LEFT_DEGREES);
  });

  it('detects fields on every page', async () => {
    const blankForm = makeBlankForm();

    const draft = await buildTemplateDraft([blankForm, blankForm], {
      detector: createFakeFieldDetector([nameSlot()]),
      printedTextReader: createPrintedTextReader(),
      store,
    });

    expect(draft.fields.map((field) => [field.key, field.pageIndex])).toEqual([
      ['name', 0],
      ['name2', 1],
    ]);
    expect(draft.pages).toHaveLength(2);
    expect(() => store.draftImagePath(draft.draftId, 1)).not.toThrow();
  });

  it('leaves out the fields in a section for bank use only', async () => {
    const blankForm = drawOn(whitePage(), (canvas) => {
      drawText(canvas, 'FOR BANK USE ONLY', [100, 785], {
        scale: 1,
        thickness: 2,
      });
      drawRectangle(canvas, [100, 800], [1500, 860], { thickness: 2 });
    });
    const bankSlot = createDetectedSlot('', {
      x: 110,
      y: 810,
      width: 1380,
      height: 40,
    });

    const draft = await buildTemplateDraft([blankForm], {
      detector: createFakeFieldDetector([nameSlot(), bankSlot]),
      printedTextReader: createPrintedTextReader('For Bank Use Only'),
      store,
    });

    expect(draft.fields.map((field) => field.box)).toEqual([nameSlot().box]);
  });

  it('names each field from its printed label, with a camelCase key and a type to match', async () => {
    const signatureSlot = createDetectedSlot('', NAME_ANSWER_BOX, {
      labelBox: NAME_LABEL_BOX,
    });

    const draft = await buildTemplateDraft([makeBlankForm()], {
      detector: createFakeFieldDetector([signatureSlot]),
      printedTextReader: createPrintedTextReader('簽名 Signature of Applicant:'),
      store,
    });

    expect(draft.fields.map((field) => [field.key, field.label, field.fieldType])).toEqual([
      ['signatureOfApplicant', '簽名 Signature of Applicant', 'signature'],
    ]);
  });
});

describe('extractFormValues', () => {
  it('extracts a written field and returns the values with how long each read took', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    const result = await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    expect(result.pages[0]?.isAligned).toBe(true);
    expect(result.values).toEqual({ name: 'Chan Tai Man' });
    expect(result.fields[0]).toMatchObject({
      status: 'confirmed',
      readDurationMs: reader.durationMs,
    });
    expect(result.fields[0]?.readings[0]).toMatchObject({ engine: 'fake', model: 'fake-model' });
    expect(result.fields[0]?.readings[0]?.fellBackFrom).toBeUndefined();
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(reader.fieldTypes).toEqual(['text']);
    expect(result.pages[0]?.imageDataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('gives the reader the field without its printed underline', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    const [crop] = reader.crops;
    if (crop === undefined) {
      throw new Error('The reader got no crop');
    }
    expect(isAllWhite(lastPartOf(crop))).toBe(true);
  });

  it('also gives the reader the field with its printed label erased but its underline left in', async () => {
    const blankForm = makeBlankForm();
    const labelAndAnswer = enclosingBox([NAME_LABEL_BOX, NAME_ANSWER_BOX]);
    const template = await createTemplateFrom([blankForm], {
      slot: createDetectedSlot('Name', labelAndAnswer),
    });
    const reader = createFakeFieldReader();

    await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    const [linesKeptCrop] = reader.linesKeptCrops;
    if (linesKeptCrop === undefined) {
      throw new Error('The reader got no lines-kept crop');
    }
    const labelPart = sliceRaster(
      linesKeptCrop,
      { top: 0, bottom: linesKeptCrop.height },
      { left: 0, right: rightEdge(NAME_LABEL_BOX) - labelAndAnswer.x },
    );
    expect(isAllWhite(labelPart)).toBe(true);
    expect(isAllWhite(lastPartOf(linesKeptCrop))).toBe(false);
  });

  it('gives the reader a box holding its printed label with the label erased', async () => {
    const blankForm = makeBlankForm();
    const labelAndAnswer = enclosingBox([NAME_LABEL_BOX, NAME_ANSWER_BOX]);
    const template = await createTemplateFrom([blankForm], {
      slot: createDetectedSlot('Name', labelAndAnswer),
    });
    const reader = createFakeFieldReader();

    const result = await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    const [crop] = reader.crops;
    if (crop === undefined) {
      throw new Error('The reader got no crop');
    }
    const labelPart = sliceRaster(
      crop,
      { top: 0, bottom: crop.height },
      { left: 0, right: rightEdge(NAME_LABEL_BOX) - labelAndAnswer.x },
    );
    expect(template.fields[0]?.box).toEqual(labelAndAnswer);
    expect(isAllWhite(labelPart)).toBe(true);
    expect(result.values).toEqual({ name: 'Chan Tai Man' });
  });

  it.each([
    ['the label read before the answer', 'Name: Chan Tai Man', 'Chan Tai Man', 'confirmed'],
    ['a reading of only the label', 'Name', '', 'review'],
  ])('leaves out %s', async (_case, reading, value, status) => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);

    const result = await extract(
      [writeOnForm(blankForm, 'Chan')],
      template,
      createFakeFieldReader({ value: reading }),
    );

    expect(result.fields[0]).toMatchObject({ value, status });
    expect(result.fields[0]?.readings[0]?.text).toBe(reading);
  });

  it('says which engine a value fell back from', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);

    const result = await extract(
      [writeOnForm(blankForm, 'Chan')],
      template,
      createFakeFieldReader({ fellBackFrom: 'omlx-comb' }),
    );

    expect(result.fields[0]?.readings[0]).toMatchObject({
      engine: 'fake',
      model: 'fake-model',
      fellBackFrom: 'omlx-comb',
    });
  });

  it('adds the lines of writing the reader found, without changing the value', async () => {
    const writingLines: WritingLines = {
      source: 'detection',
      cropWidth: 260,
      cropHeight: 50,
      textRegions: [{ top: 10, bottom: 40, left: 12, right: 220 }],
      lines: [{ top: 6, bottom: 44 }],
    };
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);

    const result = await extract(
      [writeOnForm(blankForm, 'Chan')],
      template,
      createFakeFieldReader({ writingLines }),
    );

    expect(result.fields[0]).toMatchObject({
      value: 'Chan Tai Man',
      status: 'confirmed',
      writingLines,
    });
  });

  it('leaves the lines of writing out when the reader did not split the field into lines', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);

    const result = await extract([writeOnForm(blankForm, 'Chan')], template, createFakeFieldReader());

    expect(result.fields[0]).not.toHaveProperty('writingLines');
  });

  it('sends a field with a line drawn through its block capitals for review, however sure the reader is', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const struckOut = drawOn(blankForm, (canvas) => {
      drawText(canvas, 'CHAN TAI MAN', [360, 228], {
        scale: 1.2,
        thickness: 3,
      });
      drawLine(canvas, [355, 214], [600, 210], { thickness: 3 });
    });

    const result = await extract([struckOut], template, createFakeFieldReader());

    expect(result.fields[0]).toMatchObject({ value: 'Chan Tai Man', status: 'review' });
  });

  it('confirms plain block capitals the reader is sure of', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const filledForm = drawOn(blankForm, (canvas) =>
      drawText(canvas, 'CHAN TAI MAN', [360, 228], {
        scale: 1.2,
        thickness: 3,
      }),
    );

    const result = await extract([filledForm], template, createFakeFieldReader());

    expect(result.fields[0]).toMatchObject({ value: 'Chan Tai Man', status: 'confirmed' });
  });

  it('lines up a field that a bent page moved, before checking and reading it', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    const blank = await extract([shiftRows(blankForm, BENT_ROWS)], template, reader);
    await extract([shiftRows(writeOnForm(blankForm, 'Chan'), BENT_ROWS)], template, reader);

    expect(blank.fields[0]?.status).toBe('empty');
    const [crop] = reader.crops;
    if (crop === undefined) {
      throw new Error('The reader got no crop');
    }
    expect(isAllWhite(lastPartOf(crop))).toBe(true);
  });

  it('returns the crop each field was read from, with the printed form erased', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    const result = await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    const returnedCrop = await decodeDataUrl(result.fields[0]?.cropImageDataUrl ?? '');
    const [readCrop] = reader.crops;
    expect([returnedCrop.width, returnedCrop.height]).toEqual([readCrop?.width, readCrop?.height]);
    expect(countWrittenInk(returnedCrop)).toBeGreaterThan(0);
    expect(isAllWhite(lastPartOf(returnedCrop))).toBe(true);
  });

  it('reports whether a signature field is signed without reading it', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm], {
      fieldType: 'signature',
    });
    const reader = createFakeFieldReader();

    const signed = await extract([writeOnForm(blankForm, 'Chan')], template, reader);
    const unsigned = await extract([blankForm], template, reader);

    expect(signed.fields[0]).toMatchObject({
      value: '',
      status: 'confirmed',
      readDurationMs: 0,
    });
    expect(unsigned.fields[0]).toMatchObject({ value: '', status: 'empty' });
    expect(reader.fieldTypes).toEqual([]);
  });

  it('returns a blank field as empty without reading it', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    const result = await extract([blankForm], template, reader);

    expect(result.values).toEqual({ name: '' });
    expect(result.fields[0]).toMatchObject({
      status: 'empty',
      readDurationMs: 0,
    });
    expect(reader.fieldTypes).toEqual([]);
  });

  it('reads each field from its own page', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm, blankForm]);

    const result = await extract([blankForm, writeOnForm(blankForm, 'Chan')], template);

    expect(result.values).toEqual({ name: '', name2: 'Chan Tai Man' });
    expect(result.fields.map((field) => field.pageIndex)).toEqual([0, 1]);
    expect(result.pages).toHaveLength(2);
    expect(result.pages.every((page) => page.isAligned)).toBe(true);
  });

  it('tells the reader a field is a comb when the blank form prints cell walls across it', async () => {
    const combForm = addCombTicks(makeBlankForm());
    const template = await createTemplateFrom([combForm]);
    const reader = createFakeFieldReader();

    await extract([writeOnForm(combForm, 'Chan')], template, reader);

    expect(reader.combFieldAnswers).toEqual([true]);
  });

  it('tells the reader the rows of each line of a field ruled for two lines', async () => {
    const secondLineRuleStart = [NAME_UNDERLINE_LEFT, SECOND_LINE_RULE_Y] as const;
    const secondLineRuleEnd = [NAME_UNDERLINE_RIGHT, SECOND_LINE_RULE_Y] as const;
    const twoLineForm = drawOn(makeBlankForm(), (canvas) => {
      drawLine(canvas, secondLineRuleStart, secondLineRuleEnd, { thickness: 3 });
    });
    const template = await createTemplateFrom([twoLineForm]);
    const reader = createFakeFieldReader();

    await extract([writeOnForm(twoLineForm, 'Chan')], template, reader);

    expect(reader.writingLineBands[0]).toHaveLength(2);
  });

  it('tells the reader a field with one underline has one line of writing', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    expect(reader.writingLineBands[0]).toHaveLength(1);
  });

  it('tells the reader a field with a plain underline is not a comb', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const reader = createFakeFieldReader();

    await extract([writeOnForm(blankForm, 'Chan')], template, reader);

    expect(reader.combFieldAnswers).toEqual([false]);
  });
});

describe('extractFormValues checking formats', () => {
  const TODAY = dayjs('2026-12-02');

  const extractWithFormat = async (
    {
      fieldType,
      format,
      formats,
    }: { fieldType: FieldType; format: FieldFormat; formats?: FormFormat[] },
    reader: FieldValueReader,
  ) => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm], {
      fieldType,
      format,
      formats,
    });
    const result = await extractFormValues([writeOnForm(blankForm, 'Chan')], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader,
      today: TODAY,
    });
    const [field] = result.fields;
    if (field === undefined) {
      throw new Error('No field was extracted');
    }
    return field;
  };

  const DIGITS = digitsFormat();
  const usingFormFormat = (formFormat: FormFormat): FieldFormat => ({
    kind: 'form',
    formFormatId: formFormat.id,
  });

  it('tidies a value that fits its format, keeping its status', async () => {
    const field = await extractWithFormat(
      { fieldType: 'number', format: commonFormat('hkPhoneNumber') },
      createFakeFieldReader({ value: '9123 4567' }),
    );

    expect(field).toMatchObject({ value: '91234567', status: 'confirmed' });
    expect(field.formatProblem).toBeUndefined();
  });

  it('tells the reader the rule of the form format the field uses', async () => {
    const reader = createFakeFieldReader({ value: '9123 4567' });

    await extractWithFormat(
      { fieldType: 'number', format: usingFormFormat(DIGITS), formats: [DIGITS] },
      reader,
    );

    expect(reader.formats).toEqual([DIGITS]);
  });

  it('checks a value against the form format the field uses', async () => {
    const code = patternFormat('AA9999');

    const field = await extractWithFormat(
      { fieldType: 'text', format: usingFormFormat(code), formats: [code] },
      createFakeFieldReader({ value: 'AB12345', confidence: 0.99 }),
    );

    expect(field).toMatchObject({ status: 'review', formatProblem: 'patternMismatch' });
  });

  it('sends a value that does not fit its format for review, however sure the reader is', async () => {
    const field = await extractWithFormat(
      { fieldType: 'text', format: commonFormat('hkid') },
      createFakeFieldReader({ value: 'N3699063', confidence: 0.99 }),
    );

    expect(field).toMatchObject({
      value: 'N3699063',
      status: 'review',
      formatProblem: 'invalidHkid',
    });
  });

  it('checks a date against the form’s date window on the day the form is checked', async () => {
    const recentDate = dateWindowFormat({ maxAgeMonths: 6, allowsFutureDates: false });

    const field = await extractWithFormat(
      { fieldType: 'date', format: usingFormFormat(recentDate), formats: [recentDate] },
      createFakeFieldReader({ value: '19/11/2020' }),
    );

    expect(field).toMatchObject({ status: 'review', formatProblem: 'oldDate' });
  });

  it('leaves a value unchecked when its form format is not in the template', async () => {
    const blankForm = makeBlankForm();
    const savedTemplate = await createTemplateFrom([blankForm], { fieldType: 'number' });
    const template: Template = {
      ...savedTemplate,
      fields: savedTemplate.fields.map((field) => ({ ...field, format: usingFormFormat(DIGITS) })),
    };
    const reader = createFakeFieldReader({ value: '9123 x' });

    const result = await extractFormValues([writeOnForm(blankForm, 'Chan')], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader,
    });

    expect(result.fields[0]?.formatProblem).toBeUndefined();
    expect(reader.formats).toEqual([undefined]);
  });
});

describe('extractFormValues reading fields in parallel', () => {
  const SECOND_UNDERLINE_Y = 1120;
  const secondAnswerBox: BoundingBox = {
    ...NAME_ANSWER_BOX,
    y: SECOND_UNDERLINE_Y - NAME_ANSWER_BOX.height + 3,
  };

  const makeTwoFieldForm = (): Raster =>
    drawOn(makeBlankForm(), (canvas) => {
      drawText(canvas, 'Bank:', [100, SECOND_UNDERLINE_Y - 5], {
        scale: 1.2,
        thickness: 3,
      });
      const underlineStart = [NAME_UNDERLINE_LEFT, SECOND_UNDERLINE_Y] as const;
      const underlineEnd = [NAME_UNDERLINE_RIGHT, SECOND_UNDERLINE_Y] as const;
      drawLine(canvas, underlineStart, underlineEnd, { thickness: 3 });
    });

  const fillBothFields = (blankForm: Raster): Raster =>
    drawOn(writeOnForm(blankForm, 'Chan'), (canvas) => {
      drawText(canvas, 'Hang Seng', [360, SECOND_UNDERLINE_Y - 12], {
        scale: 1.4,
        thickness: 3,
      });
    });

  /** Holds the first read open until the second has started, so they only finish if run together. */
  const createOverlapCheckingReader = (): FieldValueReader => {
    let secondReadStarted = () => {};
    const secondReadStart = new Promise<void>((resolve) => {
      secondReadStarted = resolve;
    });
    let readCount = 0;
    return {
      readField: async (): Promise<FieldReading> => {
        readCount += 1;
        const value = readCount === 1 ? 'first read' : 'second read';
        if (readCount === 1) {
          await secondReadStart;
        } else {
          secondReadStarted();
        }
        return {
          value,
          confidence: 1,
          status: 'confirmed',
          readings: [],
        };
      },
    };
  };

  it('reads fields at the same time and returns them in the template order', async () => {
    const blankForm = makeTwoFieldForm();
    const draft = await buildTemplateDraft([blankForm], {
      detector: createFakeFieldDetector([nameSlot(), createDetectedSlot('Bank', secondAnswerBox)]),
      printedTextReader: createPrintedTextReader(),
      store,
    });
    const template = await store.create({
      name: 'Form',
      draftId: draft.draftId,
      fields: draft.fields,
    });

    const result = await extractFormValues([fillBothFields(blankForm)], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader: createOverlapCheckingReader(),
      fieldReadConcurrency: 2,
    });

    expect(result.fields.map((field) => [field.key, field.value])).toEqual([
      ['name', 'first read'],
      ['bank', 'second read'],
    ]);
  });

  it('shows the pages and fields to read first, then tells about each field as soon as it is read', async () => {
    const blankForm = makeTwoFieldForm();
    const draft = await buildTemplateDraft([blankForm], {
      detector: createFakeFieldDetector([nameSlot(), createDetectedSlot('Bank', secondAnswerBox)]),
      printedTextReader: createPrintedTextReader(),
      store,
    });
    const template = await store.create({
      name: 'Form',
      draftId: draft.draftId,
      fields: draft.fields,
    });
    let releaseFirstRead = () => {};
    const firstReadReleased = new Promise<void>((resolve) => {
      releaseFirstRead = resolve;
    });
    let readCount = 0;
    const reader: FieldValueReader = {
      readField: async (): Promise<FieldReading> => {
        readCount += 1;
        if (readCount === 1) {
          await firstReadReleased;
        }
        return {
          value: 'read',
          confidence: 1,
          status: 'confirmed',
          readings: [],
        };
      },
    };

    const extraction = await prepareExtraction([fillBothFields(blankForm)], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader,
      fieldReadConcurrency: 2,
    });

    expect(readCount).toBe(0);
    expect(extraction.pages).toEqual([expect.objectContaining({ pageIndex: 0, isAligned: true })]);
    expect(extraction.fields.map((field) => field.key)).toEqual(['name', 'bank']);
    expect(extraction.fields[0]).not.toHaveProperty('value');

    const readKeys: string[] = [];
    const result = await extraction.readFields((field) => {
      readKeys.push(field.key);
      releaseFirstRead();
    });

    expect(readKeys).toEqual(['bank', 'name']);
    expect(result.pages).toEqual(extraction.pages);
  });

  it.each([
    ['a blank field', 'text', 'empty', (blankForm: Raster) => writeOnForm(blankForm, 'Chan')],
    ['a signature', 'signature', 'confirmed', fillBothFields],
  ] as const)(
    'tells about %s without waiting behind a field the reader is still reading',
    async (_case, bankFieldType, bankStatus, fillForm) => {
      const blankForm = makeTwoFieldForm();
      const draft = await buildTemplateDraft([blankForm], {
        detector: createFakeFieldDetector([
          nameSlot(),
          createDetectedSlot('Bank', secondAnswerBox),
        ]),
        printedTextReader: createPrintedTextReader(),
        store,
      });
      const template = await store.create({
        name: 'Form',
        draftId: draft.draftId,
        fields: draft.fields.map((field) =>
          field.key === 'bank' ? { ...field, fieldType: bankFieldType } : field,
        ),
      });
      let releaseRead = () => {};
      const readReleased = new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      const reader: FieldValueReader = {
        readField: async (): Promise<FieldReading> => {
          await readReleased;
          return {
            value: 'read',
            confidence: 1,
            status: 'confirmed',
            readings: [],
          };
        },
      };
      const extraction = await prepareExtraction([fillForm(blankForm)], {
        template,
        blankPages: await store.loadBlankPages(template),
        reader,
        fieldReadConcurrency: 1,
      });

      const reportedFields: [string, string][] = [];
      const result = await extraction.readFields((field) => {
        reportedFields.push([field.key, field.status]);
        releaseRead();
      });

      expect(reportedFields).toEqual([
        ['bank', bankStatus],
        ['name', 'confirmed'],
      ]);
      expect(result.fields.map((field) => field.key)).toEqual(['name', 'bank']);
    },
  );
});

describe('extractFormValues steps and box checks', () => {
  const prepareNameFormExtraction = async (sources: Partial<ExtractionSources> = {}) => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    return prepareExtraction([writeOnForm(blankForm, 'Chan')], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader: createFakeFieldReader(),
      ...sources,
    });
  };

  it('tells each step as it starts, in the order the work is done', async () => {
    const steps: ExtractionStep[] = [];

    const extraction = await prepareNameFormExtraction({
      onStep: (step) => {
        steps.push(step);
      },
    });
    const stepsBeforeReading = [...steps];
    await extraction.readFields();

    expect(stepsBeforeReading).toEqual(['straightening', 'matchingPages', 'liningUp']);
    expect(steps).toEqual([
      'straightening',
      'matchingPages',
      'liningUp',
      'checkingBoxes',
      'readingFields',
    ]);
  });

  it('adds what the box classifier saw to each field, without changing the value', async () => {
    const classifier = createFakeBoxClassifier();
    const reportedFields: ExtractedField[] = [];
    const extraction = await prepareNameFormExtraction({ boxClassifier: classifier });

    const result = await extraction.readFields((field) => reportedFields.push(field));

    expect(reportedFields[0]?.boxCheck).toEqual(FAKE_WRITTEN_BOX_CHECK);
    expect(result.fields[0]).toMatchObject({
      value: 'Chan Tai Man',
      status: 'confirmed',
      boxCheck: FAKE_WRITTEN_BOX_CHECK,
    });
    expect(classifier.checkedBoxes).toHaveLength(1);
  });

  it('still reads every field when the box classifier cannot be loaded', async () => {
    const extraction = await prepareNameFormExtraction({
      boxClassifier: createFakeBoxClassifier({ isUnavailable: true }),
    });

    const result = await extraction.readFields();

    expect(result.fields[0]).toMatchObject({ value: 'Chan Tai Man', status: 'confirmed' });
    expect(result.fields[0]).not.toHaveProperty('boxCheck');
  });
});

describe('extractFormValues lining fields up', () => {
  it('extracts the same fields with worker threads as on the calling thread', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const scan = shiftPage(writeOnForm(blankForm, 'Chan'), [9, -7]);
    const fieldAligner = createWorkerFieldAligner({ workerCount: 2 });

    try {
      const onWorkers = await extractFormValues([scan], {
        template,
        blankPages: await store.loadBlankPages(template),
        reader: createFakeFieldReader(),
        fieldAligner,
      });
      const onCallingThread = await extract([scan], template);

      expect(onWorkers.fields).toEqual(onCallingThread.fields);
    } finally {
      await fieldAligner.close();
    }
  });

  it('fails the extraction with the reason a field could not be lined up', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([blankForm]);
    const brokenAligner: FieldAligner = {
      ...inProcessFieldAligner,
      align: async () => {
        throw new Error('The aligner stopped');
      },
    };

    const extraction = extractFormValues([writeOnForm(blankForm, 'Chan')], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader: createFakeFieldReader(),
      fieldAligner: brokenAligner,
    });

    await expect(extraction).rejects.toThrow('The aligner stopped');
  });
});

describe('extractFormValues straightening preview', () => {
  it('sends each page before and after straightening, and how far it was turned, when asked to', async () => {
    const template = await createTemplateFrom([makeBlankForm()]);
    const tiltedScan = rotatePage(writeOnForm(makeBlankForm(), 'Chan'), {
      angleDegrees: SCAN_TILT_DEGREES,
      scale: 1,
    });

    const result = await extractFormValues([tiltedScan], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader: createFakeFieldReader(),
      shouldShowStraighteningPreview: true,
    });

    const preview = result.pages[0]?.straighteningPreview;
    expect(preview?.tiltDegrees).toBeCloseTo(SCAN_TILT_DEGREES, 1);
    const uploadedPage = await decodeDataUrl(preview?.uploadedImageDataUrl ?? '');
    expect(Math.abs(measureTiltDegrees(uploadedPage) - SCAN_TILT_DEGREES)).toBeLessThan(
      MAX_TILT_LEFT_DEGREES,
    );
    const straightenedPage = await decodeDataUrl(preview?.straightenedImageDataUrl ?? '');
    expect(Math.abs(measureTiltDegrees(straightenedPage))).toBeLessThan(MAX_TILT_LEFT_DEGREES);
  });

  it('leaves the preview out unless asked for it', async () => {
    const template = await createTemplateFrom([makeBlankForm()]);

    const result = await extract([writeOnForm(makeBlankForm(), 'Chan')], template);

    expect(result.pages[0]).not.toHaveProperty('straighteningPreview');
  });
});

describe('extractFormValues with page marks', () => {
  const markedPages = (): Raster[] => {
    const blankForm = makeBlankForm();
    return [addPageMarks(blankForm, 1), addPageMarks(blankForm, 2)];
  };

  it('reads pages scanned in a different order', async () => {
    const template = await createTemplateFrom(markedPages());
    const [firstPage, secondPage] = await store.loadBlankPages(template);
    if (firstPage === undefined || secondPage === undefined) {
      throw new Error('Template pages missing');
    }

    const result = await extract([writeOnForm(secondPage, 'Chan'), firstPage], template);

    expect(result.values).toEqual({ name: '', name2: 'Chan Tai Man' });
    expect(result.pages.map((page) => [page.pageIndex, page.scanPageNumber])).toEqual([
      [0, 2],
      [1, 1],
    ]);
  });

  it('allows pages without fields to be left out of the scan', async () => {
    const template = await createTemplateFrom(markedPages(), {
      keepField: (field) => field.pageIndex === 0,
    });
    const [firstPage] = await store.loadBlankPages(template);
    if (firstPage === undefined) {
      throw new Error('Template page missing');
    }

    const result = await extract([writeOnForm(firstPage, 'Chan')], template);

    expect(result.values).toEqual({ name: 'Chan Tai Man' });
    expect(result.pages.map((page) => [page.pageIndex, page.scanPageNumber])).toEqual([[0, 1]]);
  });

  it('rejects a scan missing a page with fields', async () => {
    const template = await createTemplateFrom(markedPages());
    const [firstPage] = await store.loadBlankPages(template);
    if (firstPage === undefined) {
      throw new Error('Template page missing');
    }

    const extraction = extract([firstPage], template);

    await expect(extraction).rejects.toThrow('fields on them: 2');
    await expect(extraction).rejects.toMatchObject({ pageNumbers: [2] });
  });

  it('rejects a scan with no page of a template without fields', async () => {
    const blankForm = makeBlankForm();
    const template = await createTemplateFrom([addPageMarks(blankForm, 1)], {
      keepField: () => false,
    });

    const extraction = extract([addPageMarks(blankForm, 4)], template);

    await expect(extraction).rejects.toThrow(MissingFormPagesError);
    await expect(extraction).rejects.toMatchObject({ pageNumbers: [1] });
  });
});

const PERSONAL_BOX: BoundingBox = { x: 200, y: 1100, width: 40, height: 40 };
const JOINT_BOX: BoundingBox = { x: 600, y: 1100, width: 40, height: 40 };
const TICK_COLOUR = [120, 40, 20] as const;
const TICK_INSET_PX = 8;
const TICK_THICKNESS = 4;

const createAccountTypeTemplate = async (blankForm: Raster): Promise<Template> => {
  const accountType: TemplateField = {
    id: 'account-type',
    key: 'account_type',
    label: 'Account Type',
    fieldType: 'choice',
    pageIndex: 0,
    box: enclosingBox([PERSONAL_BOX, JOINT_BOX]),
    options: [
      { id: 'personal', label: 'Personal', box: PERSONAL_BOX },
      { id: 'joint', label: 'Joint', box: JOINT_BOX },
    ],
  };
  const draftId = await store.saveDraftImages([blankForm]);
  return store.create({ name: 'Choices', draftId, fields: [accountType] });
};

const tick = (page: Raster, boxes: BoundingBox[]): Raster =>
  drawOn(page, (canvas) => {
    for (const box of boxes) {
      drawLine(
        canvas,
        [box.x + TICK_INSET_PX, box.y + TICK_INSET_PX],
        [box.x + box.width - TICK_INSET_PX, box.y + box.height - TICK_INSET_PX],
        { colour: TICK_COLOUR, thickness: TICK_THICKNESS },
      );
    }
  });

describe('extractFormValues with a format that follows a choice', () => {
  const HKID_CARD_BOX = PERSONAL_BOX;
  const PASSPORT_BOX = JOINT_BOX;
  const documentType: TemplateField = {
    id: 'document-type',
    key: 'documentType',
    label: 'Document Type',
    fieldType: 'choice',
    pageIndex: 0,
    box: enclosingBox([HKID_CARD_BOX, PASSPORT_BOX]),
    options: [
      { id: 'hkid-card', label: 'HKID Card', box: HKID_CARD_BOX },
      { id: 'passport', label: 'Passport', box: PASSPORT_BOX },
    ],
  };
  const documentNo: TemplateField = {
    id: 'document-no',
    key: 'documentNo',
    label: 'Document No.',
    fieldType: 'text',
    pageIndex: 0,
    box: NAME_ANSWER_BOX,
    options: [],
    format: {
      kind: 'followsChoice',
      choiceFieldId: documentType.id,
      formatsByOption: { 'hkid-card': commonFormat('hkid') },
    },
  };

  const extractDocumentNo = async (ticked: BoundingBox[]) => {
    const blankForm = makeBlankForm();
    const draftId = await store.saveDraftImages([blankForm]);
    const template = await store.create({
      name: 'Bank form',
      draftId,
      fields: [documentNo, documentType],
    });
    const reader = createFakeFieldReader({
      value: 'N3699063',
      confidence: 0.99,
    });
    const filledForm = drawOn(blankForm, (canvas) =>
      drawText(canvas, 'N3699063', [360, 228], { scale: 1.2, thickness: 3 }),
    );
    const extraction = await prepareExtraction([tick(filledForm, ticked)], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader,
    });
    const readFieldKeys: string[] = [];
    const result = await extraction.readFields((field) => readFieldKeys.push(field.key));
    return { result, reader, readFieldKeys };
  };

  it('checks the value with the format of the ticked option', async () => {
    const { result } = await extractDocumentNo([HKID_CARD_BOX]);

    expect(result.fields.map((field) => field.key)).toEqual(['documentNo', 'documentType']);
    expect(result.fields[0]).toMatchObject({
      status: 'review',
      formatProblem: 'invalidHkid',
    });
  });

  it.each([
    ['an option without a format is ticked', [PASSPORT_BOX]],
    ['no option is ticked', []],
    ['several options are ticked', [HKID_CARD_BOX, PASSPORT_BOX]],
  ])('leaves the value unchecked when %s', async (_case, ticked) => {
    const { result } = await extractDocumentNo(ticked);

    expect(result.fields[0]).toMatchObject({
      value: 'N3699063',
      status: 'confirmed',
    });
    expect(result.fields[0]?.formatProblem).toBeUndefined();
  });

  it.each([
    ['the format of the ticked option', [HKID_CARD_BOX], commonFormat('hkid')],
    ['no format when the ticked option has none', [PASSPORT_BOX], undefined],
  ])('tells the reader %s', async (_case, ticked, format) => {
    const { reader } = await extractDocumentNo(ticked);

    expect(reader.formats).toEqual([format]);
  });

  it('looks up a form format given to the ticked option', async () => {
    const passportNo = patternFormat('A9999999');
    const blankForm = makeBlankForm();
    const draftId = await store.saveDraftImages([blankForm]);
    const template = await store.create({
      name: 'Bank form',
      draftId,
      formats: [passportNo],
      fields: [
        {
          ...documentNo,
          format: {
            kind: 'followsChoice',
            choiceFieldId: documentType.id,
            formatsByOption: { passport: { kind: 'form', formFormatId: passportNo.id } },
          },
        },
        documentType,
      ],
    });
    const reader = createFakeFieldReader({ value: 'N3699063' });

    const result = await extractFormValues([tick(writeOnForm(blankForm, 'N3699063'), [PASSPORT_BOX])], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader,
    });

    expect(reader.formats).toEqual([passportNo]);
    expect(result.fields[0]?.formatProblem).toBeUndefined();
  });

  it('reports the choice before the field that waits for it', async () => {
    const { readFieldKeys } = await extractDocumentNo([HKID_CARD_BOX]);

    expect(readFieldKeys).toEqual(['documentType', 'documentNo']);
  });

  it('leaves the value unchecked when the choice it follows is not in the template', async () => {
    const blankForm = makeBlankForm();
    const draftId = await store.saveDraftImages([blankForm]);
    const savedTemplate = await store.create({
      name: 'Bank form',
      draftId,
      fields: [documentType],
    });
    const template = { ...savedTemplate, fields: [documentNo] };

    const result = await extractFormValues([writeOnForm(blankForm, 'N3699063')], {
      template,
      blankPages: await store.loadBlankPages(template),
      reader: createFakeFieldReader({ value: 'N3699063' }),
    });

    expect(result.fields[0]?.formatProblem).toBeUndefined();
  });
});

describe('extractFormValues for choices', () => {
  it.each([
    ['one option ticked', [PERSONAL_BOX], 'Personal', 'confirmed'],
    ['no option ticked', [], '', 'empty'],
    ['several options ticked', [PERSONAL_BOX, JOINT_BOX], 'Personal, Joint', 'review'],
  ])('uses the ticked option labels as the value with %s', async (_case, ticked, value, status) => {
    const blankForm = makeBlankForm();
    const template = await createAccountTypeTemplate(blankForm);
    const reader = createFakeFieldReader();

    const result = await extract([tick(blankForm, ticked)], template, reader);

    expect(result.values).toEqual({ account_type: value });
    expect(result.fields[0]).toMatchObject({ status, readDurationMs: 0 });
    expect(reader.fieldTypes).toEqual([]);
  });

  it('returns the tick boxes as the crop the choice was read from', async () => {
    const blankForm = makeBlankForm();
    const template = await createAccountTypeTemplate(blankForm);

    const result = await extract([tick(blankForm, [PERSONAL_BOX])], template);

    const crop = await decodeDataUrl(result.fields[0]?.cropImageDataUrl ?? '');
    const choiceBox = enclosingBox([PERSONAL_BOX, JOINT_BOX]);
    expect([crop.width, crop.height]).toEqual([
      choiceBox.width + 2 * FIELD_CROP_MARGIN_PX,
      choiceBox.height + 2 * FIELD_CROP_MARGIN_PX,
    ]);
  });
});
