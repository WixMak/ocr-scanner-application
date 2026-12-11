import dayjs, { type Dayjs } from 'dayjs';
import { MissingFormPagesError } from '../shared/errors.js';
import { alignToReference, type AlignmentResult } from '../pages/alignment.js';
import { hasCombCells } from '../fields/combCells.js';
import { deskewPage, type DeskewResult } from '../pages/deskew.js';
import { cropFieldArea, type FieldArea } from '../fields/fieldAlignment.js';
import { inProcessFieldAligner, type FieldAligner } from '../fields/fieldAlignmentPool.js';
import {
  coverPrintedText,
  eraseFormPrint,
  erasePrintedInk,
  findPrintedInk,
  findPrintedLineMargin,
  findPrintedLines,
  findPrintedMarks,
  hasAddedInk,
  hasWritingLeft,
  leaveOutPrintedLines,
} from '../fields/ink.js';
import { cropBox, encodeJpegDataUrl, enclosingBox, normalisePageWidth } from '../pages/page.js';
import type { Raster, RowRange } from '../shared/raster.js';
import { hasStrikeThroughLine, type FieldCrops } from '../fields/strikeThrough.js';
import { findWritingLineBands } from '../fields/writingLines.js';
import { stripLeadingLabel } from '../reading/textNormalisation.js';
import type { BoxClassifier } from '../boxChecks/boxClassifier.js';
import type { CropReader, FieldValueReader, Reading } from '../reading/types.js';
import type {
  BoundingBox,
  BoxCheck,
  ChoiceOption,
  ExtractedField,
  ExtractionResult,
  ExtractionStep,
  FieldFormat,
  FieldStatus,
  FixedFieldFormat,
  FormatRule,
  FormFormat,
  PageSize,
  PendingField,
  ResultPage,
  StraighteningPreview,
  Template,
  TemplateDraft,
  TemplateField,
} from '../shared/schemas.js';
import { millisecondsSince, startTimer } from '../shared/timing.js';
import { mapWithConcurrency } from '../shared/concurrency.js';
import { roundToDecimals } from '../shared/rounding.js';
import { checkTemplateBoxes } from '../boxChecks/boxChecks.js';
import { checkFieldFormat, type FormatCheck } from '../formats/fieldFormats.js';
import {
  findPrintedTextLines,
  refineDetectedSlots,
  type BlankFormFieldDetector,
} from '../templates/fieldDetection.js';
import { readFieldLabels } from '../templates/fieldLabels.js';
import { suggestTemplateFields } from '../templates/fieldSuggestions.js';
import { pairScannedPages, type PagePair } from '../pages/pagePairing.js';
import { dropStaffOnlySections } from '../templates/staffOnlySections.js';
import type { TemplateStore } from '../templates/templateStore.js';

// Extra pixels around each field so small alignment errors don't clip handwriting.
const FIELD_CROP_MARGIN_PX = 8;
const CHOSEN_OPTIONS_SEPARATOR = ', ';
const CONFIDENCE_DECIMALS = 4;
const CERTAIN = 1;
const TILT_DECIMALS = 2;
const ONE_FIELD_AT_A_TIME = 1;

export type FieldDetectionTools = {
  detector: BlankFormFieldDetector;
  printedTextReader: CropReader;
};

export const buildTemplateDraft = async (
  pageImages: Raster[],
  { store, ...detectionTools }: FieldDetectionTools & { store: TemplateStore },
): Promise<TemplateDraft> => {
  const normalisedPages = pageImages.map((page) => prepareScannedPage(page).image);
  return {
    draftId: await store.saveDraftImages(normalisedPages),
    pages: normalisedPages.map(measurePage),
    fields: await detectTemplateFields(normalisedPages, detectionTools),
  };
};

export const detectTemplateFields = async (
  normalisedPages: Raster[],
  { detector, printedTextReader }: FieldDetectionTools,
): Promise<TemplateField[]> => {
  const slotsByPage = [];
  for (const page of normalisedPages) {
    const slots = refineDetectedSlots(page, detector.detectFields(page));
    const memberSlots = await dropStaffOnlySections(page, slots, printedTextReader);
    slotsByPage.push(await readFieldLabels(page, memberSlots, printedTextReader));
  }
  return suggestTemplateFields(slotsByPage);
};

export type ExtractionSources = {
  template: Template;
  blankPages: Raster[];
  reader: FieldValueReader;
  /** How many fields are read at once; the model server queues what it cannot run in parallel. */
  fieldReadConcurrency?: number;
  fieldAligner?: FieldAligner;
  shouldShowStraighteningPreview?: boolean;
  /** The day the form is checked on, which decides whether a date is recent. */
  today?: Dayjs;
  /** Checks each field before it is read; its answers are shown, never acted on. */
  boxClassifier?: BoxClassifier;
  /** Told as each step of the work starts, to show progress. */
  onStep?: (step: ExtractionStep) => void | Promise<void>;
};

/** A scanned page level and ready to read, kept with the page as it was uploaded. */
type PreparedPage = DeskewResult & { uploaded: Raster };

type FieldSources = {
  filledArea: FieldArea;
  blankForm: Raster;
  printedInk: Raster;
  printedTextOnly: Raster;
  printedMarks: Raster;
  printedLineMargin: Raster;
  reader: FieldValueReader;
  today: Dayjs;
};

type AlignedField = {
  field: TemplateField;
  /** Where the field comes in the template, so fields read in any order are returned in order. */
  templateIndex: number;
  filledArea: Promise<FieldArea>;
};

type TemplateOrderedField = { templateIndex: number; field: ExtractedField };

type CroppedField = PendingField & Pick<ExtractedField, 'cropImageDataUrl'>;

type FieldToRead = {
  kind: 'toRead';
  field: TemplateField;
  croppedField: CroppedField;
  crops: FieldCrops;
  writingOnly: Raster;
  linesKeptCrop: Raster;
  isCombField: boolean;
  writingLineBands: RowRange[];
};

/** A blank or signature field is finished once cropped; any other field still needs the reader. */
type PreparedWrittenField = { kind: 'finished'; field: ExtractedField } | FieldToRead;

type ChoiceReading = {
  extracted: TemplateOrderedField;
  tickedOptionIds: string[];
};

/** A filled form lined up with its template, with pages ready to show before any field is read. */
export type PreparedExtraction = {
  pages: ResultPage[];
  fields: PendingField[];
  /** Reads every field, telling `onFieldRead` about each one as soon as it is read. */
  readFields: (onFieldRead?: (field: ExtractedField) => void) => Promise<ExtractionResult>;
};

export const extractFormValues = async (
  pageImages: Raster[],
  sources: ExtractionSources,
): Promise<ExtractionResult> => (await prepareExtraction(pageImages, sources)).readFields();

/** Throws before any field is read when the scan cannot be used, such as when a page is missing. */
export const prepareExtraction = async (
  pageImages: Raster[],
  {
    template,
    blankPages,
    reader,
    fieldReadConcurrency = ONE_FIELD_AT_A_TIME,
    fieldAligner = inProcessFieldAligner,
    shouldShowStraighteningPreview = false,
    today = dayjs(),
    boxClassifier,
    onStep = ignoreStep,
  }: ExtractionSources,
): Promise<PreparedExtraction> => {
  const startedAt = startTimer();
  await onStep('straightening');
  const preparedPages = pageImages.map(prepareScannedPage);
  const scannedPages = preparedPages.map((page) => page.image);
  await onStep('matchingPages');
  const pagePairs = pairScannedPages(scannedPages, blankPages);
  ensureFormPagesWereScanned(template, pagePairs);
  await onStep('liningUp');
  const alignments = new Map(
    pagePairs.map((pair) => [
      pair.templatePageIndex,
      alignToReference(
        pageAt(scannedPages, pair.scanPageIndex),
        pageAt(blankPages, pair.templatePageIndex),
      ),
    ]),
  );
  const printToEraseByPage = new Map(
    pagePairs.map((pair) => [
      pair.templatePageIndex,
      findPrintToErase(pageAt(blankPages, pair.templatePageIndex)),
    ]),
  );
  // Every field is handed to the aligner at once, so its workers stay busy while fields are read.
  const alignedFields = template.fields.map((field, templateIndex) => ({
    field,
    templateIndex,
    filledArea: alignField(fieldAligner, field, {
      filledPage: entryForPage(alignments, field.pageIndex).image,
      blankPage: pageAt(blankPages, field.pageIndex),
    }),
  }));
  const pages: ResultPage[] = [];
  for (const pair of pagePairs) {
    const resultPage = await toResultPage(
      pair,
      template,
      entryForPage(alignments, pair.templatePageIndex),
    );
    pages.push(
      shouldShowStraighteningPreview
        ? {
            ...resultPage,
            straighteningPreview: await toStraighteningPreview(
              pageAt(preparedPages, pair.scanPageIndex),
            ),
          }
        : resultPage,
    );
  }
  const readFields = async (
    onFieldRead: (field: ExtractedField) => void = ignoreReadField,
  ): Promise<ExtractionResult> => {
    await onStep('checkingBoxes');
    const boxChecks = await checkTemplateBoxes(
      boxClassifier,
      template.fields,
      (pageIndex) => entryForPage(alignments, pageIndex).image,
    );
    const withBoxCheck = (field: ExtractedField): ExtractedField =>
      addBoxCheck(field, boxChecks.get(field.fieldId));
    const reportFieldRead = (field: ExtractedField): void => onFieldRead(withBoxCheck(field));
    await onStep('readingFields');
    const sourcesFor = async ({ field, filledArea }: AlignedField): Promise<FieldSources> => ({
      filledArea: await filledArea,
      blankForm: pageAt(blankPages, field.pageIndex),
      ...entryForPage(printToEraseByPage, field.pageIndex),
      reader,
      today,
    });
    const readChoice = async (alignedField: AlignedField): Promise<ChoiceReading> => {
      const choiceReading = await extractChoiceField(alignedField, await sourcesFor(alignedField));
      reportFieldRead(choiceReading.extracted.field);
      return choiceReading;
    };
    // Tick boxes need no model, so they are read at once; a format following a choice waits.
    const choiceReadings = new Map(
      alignedFields
        .filter(({ field }) => field.fieldType === 'choice')
        .map((alignedField) => [
          alignedField.field.id,
          keepFailureHandled(readChoice(alignedField)),
        ]),
    );
    const prepareWritten = async (alignedField: AlignedField): Promise<PreparedWrittenField> => {
      const prepared = await prepareWrittenField(
        alignedField.field,
        await sourcesFor(alignedField),
      );
      if (prepared.kind === 'finished') {
        reportFieldRead(prepared.field);
      }
      return prepared;
    };
    const formFormatsById = new Map(template.formats.map((format) => [format.id, format]));
    // Blank and signature fields need no model, so they are reported without waiting in line.
    const preparedWrittenFields = alignedFields
      .filter(({ field }) => field.fieldType !== 'choice')
      .map((alignedField) => ({
        templateIndex: alignedField.templateIndex,
        format: alignedField.field.format,
        prepared: keepFailureHandled(prepareWritten(alignedField)),
      }));
    const writtenFields = await mapWithConcurrency(
      preparedWrittenFields,
      fieldReadConcurrency,
      async ({ templateIndex, format, prepared }): Promise<TemplateOrderedField> => {
        const preparedField = await prepared;
        if (preparedField.kind === 'finished') {
          return { templateIndex, field: preparedField.field };
        }
        const field = await readWrittenField(preparedField, {
          reader,
          today,
          format: await resolveFormat(format, { choiceReadings, formFormatsById }),
        });
        reportFieldRead(field);
        return { templateIndex, field };
      },
    );
    const choiceFields = (await Promise.all(choiceReadings.values())).map(
      (choiceReading) => choiceReading.extracted,
    );
    const fields = [...choiceFields, ...writtenFields]
      .sort((first, second) => first.templateIndex - second.templateIndex)
      .map(({ field }) => withBoxCheck(field));
    return {
      templateId: template.id,
      templateName: template.name,
      pages,
      values: Object.fromEntries(fields.map((field) => [field.key, field.value])),
      fields,
      durationMs: millisecondsSince(startedAt),
    };
  };
  return { pages, fields: template.fields.map(toPendingField), readFields };
};

const ignoreReadField = (): void => undefined;

const ignoreStep = (): void => undefined;

const addBoxCheck = (field: ExtractedField, boxCheck: BoxCheck | undefined): ExtractedField =>
  boxCheck === undefined ? field : { ...field, boxCheck };

const toPendingField = (field: TemplateField): PendingField => ({
  fieldId: field.id,
  key: field.key,
  label: field.label,
  fieldType: field.fieldType,
  pageIndex: field.pageIndex,
  box: field.box,
});

const prepareScannedPage = (page: Raster): PreparedPage => {
  const uploaded = normalisePageWidth(page);
  return { ...deskewPage(uploaded), uploaded };
};

const toStraighteningPreview = async (page: PreparedPage): Promise<StraighteningPreview> => ({
  uploadedImageDataUrl: await encodeJpegDataUrl(page.uploaded),
  straightenedImageDataUrl: await encodeJpegDataUrl(page.image),
  tiltDegrees: roundToDecimals(page.tiltDegrees, TILT_DECIMALS),
});

/**
 * A field's box can hold its printed label, which must never be read as part of the answer. Some
 * readers are given the field with only its printed text erased, its lines left in.
 */
const findPrintToErase = (
  blankPage: Raster,
): Pick<FieldSources, 'printedInk' | 'printedTextOnly' | 'printedMarks' | 'printedLineMargin'> => {
  const printedTextBoxes = findPrintedTextLines(blankPage).map((line) => line.box);
  const printedInk = findPrintedInk(blankPage);
  const printedLines = findPrintedLines(blankPage);
  return {
    printedInk: coverPrintedText(printedInk, printedTextBoxes),
    printedTextOnly: coverPrintedText(
      leaveOutPrintedLines(printedInk, printedLines),
      printedTextBoxes,
    ),
    printedMarks: coverPrintedText(findPrintedMarks(blankPage), printedTextBoxes),
    printedLineMargin: findPrintedLineMargin(blankPage),
  };
};

const alignField = (
  fieldAligner: FieldAligner,
  field: TemplateField,
  { filledPage, blankPage }: { filledPage: Raster; blankPage: Raster },
): Promise<FieldArea> => {
  return keepFailureHandled(
    fieldAligner.align(filledPage, blankPage, enclosingBox(readBoxes(field))),
  );
};

/**
 * For work started before it is awaited: this only keeps a failure that comes after an earlier
 * one from going unhandled, which would stop the server. Awaiting the result still throws.
 */
const keepFailureHandled = <Result>(work: Promise<Result>): Promise<Result> => {
  work.catch(() => undefined);
  return work;
};

type FormatSources = {
  choiceReadings: ReadonlyMap<string, Promise<ChoiceReading>>;
  formFormatsById: ReadonlyMap<string, FormFormat>;
};

/** A common format is its own rule; a form format is looked up in the template's formats. */
const toFormatRule = (
  format: FixedFieldFormat | undefined,
  formFormatsById: ReadonlyMap<string, FormFormat>,
): FormatRule | undefined =>
  format?.kind === 'form' ? formFormatsById.get(format.formFormatId) : format;

/** A format that follows a choice applies only when exactly one of its options is ticked. */
const resolveFormat = async (
  format: FieldFormat | undefined,
  { choiceReadings, formFormatsById }: FormatSources,
): Promise<FormatRule | undefined> => {
  if (format?.kind !== 'followsChoice') {
    return toFormatRule(format, formFormatsById);
  }
  const choiceReading = choiceReadings.get(format.choiceFieldId);
  if (choiceReading === undefined) {
    return undefined;
  }
  const [onlyTickedOptionId, ...otherTickedOptionIds] = (await choiceReading).tickedOptionIds;
  if (onlyTickedOptionId === undefined || otherTickedOptionIds.length > 0) {
    return undefined;
  }
  return toFormatRule(format.formatsByOption[onlyTickedOptionId], formFormatsById);
};

/** A choice is read from its tick boxes; every other field from its own box. */
const readBoxes = (field: TemplateField): BoundingBox[] => [
  field.box,
  ...field.options.map((option) => option.box),
];

const pageAt = <Page>(pages: Page[], pageIndex: number): Page => {
  const page = pages[pageIndex];
  if (page === undefined) {
    throw new RangeError(`No page ${pageIndex}`);
  }
  return page;
};

const entryForPage = <Entry>(entriesByPage: Map<number, Entry>, pageIndex: number): Entry => {
  const entry = entriesByPage.get(pageIndex);
  if (entry === undefined) {
    throw new RangeError(`Page ${pageIndex} was not scanned`);
  }
  return entry;
};

/** Pages without fields, such as terms and conditions, may be left out of the scan. */
const ensureFormPagesWereScanned = (template: Template, pagePairs: PagePair[]): void => {
  const scannedTemplatePages = new Set(pagePairs.map((pair) => pair.templatePageIndex));
  const pagesWithFields = new Set(template.fields.map((field) => field.pageIndex));
  const missingPages = [...pagesWithFields]
    .filter((pageIndex) => !scannedTemplatePages.has(pageIndex))
    .sort((first, second) => first - second);
  if (missingPages.length > 0) {
    throw new MissingFormPagesError(missingPages.map((pageIndex) => pageIndex + 1));
  }
  if (pagePairs.length === 0) {
    throw new MissingFormPagesError(template.pages.map((_page, pageIndex) => pageIndex + 1));
  }
};

const toResultPage = async (
  pair: PagePair,
  template: Template,
  alignment: AlignmentResult,
): Promise<ResultPage> => {
  const pageSize = template.pages[pair.templatePageIndex];
  if (pageSize === undefined) {
    throw new RangeError(`No template page ${pair.templatePageIndex}`);
  }
  return {
    pageIndex: pair.templatePageIndex,
    scanPageNumber: pair.scanPageIndex + 1,
    imageDataUrl: await encodeJpegDataUrl(alignment.image),
    imageWidth: pageSize.imageWidth,
    imageHeight: pageSize.imageHeight,
    isAligned: alignment.isAligned,
  };
};

const measurePage = (page: Raster): PageSize => ({
  imageWidth: page.width,
  imageHeight: page.height,
});

const extractChoiceField = async (
  { field, templateIndex }: AlignedField,
  { filledArea, blankForm }: FieldSources,
): Promise<ChoiceReading> => {
  const tickedOptions = findTickedOptions(field, filledArea, blankForm);
  const extractedField: ExtractedField = {
    ...toPendingField(field),
    cropImageDataUrl: await encodeJpegDataUrl(
      cropFieldArea(filledArea, field.box, FIELD_CROP_MARGIN_PX),
    ),
    value: tickedOptions.map((option) => option.label).join(CHOSEN_OPTIONS_SEPARATOR),
    confidence: CERTAIN,
    status: choiceStatus(tickedOptions.length),
    readings: [],
    readDurationMs: 0,
  };
  return {
    extracted: { templateIndex, field: extractedField },
    tickedOptionIds: tickedOptions.map((option) => option.id),
  };
};

const prepareWrittenField = async (
  field: TemplateField,
  {
    filledArea,
    blankForm,
    printedInk,
    printedTextOnly,
    printedMarks,
    printedLineMargin,
  }: FieldSources,
): Promise<PreparedWrittenField> => {
  const crops: FieldCrops = {
    filledCrop: cropFieldArea(filledArea, field.box, FIELD_CROP_MARGIN_PX),
    blankCrop: cropBox(blankForm, field.box, FIELD_CROP_MARGIN_PX),
    printedInkCrop: cropBox(printedInk, field.box, FIELD_CROP_MARGIN_PX),
  };
  const writingOnly = eraseFormPrint(crops.filledCrop, {
    printedMarksCrop: cropBox(printedMarks, field.box, FIELD_CROP_MARGIN_PX),
    printedLineMarginCrop: cropBox(printedLineMargin, field.box, FIELD_CROP_MARGIN_PX),
  });
  const isWrittenIn = hasWritingLeft(writingOnly);
  const croppedField: CroppedField = {
    ...toPendingField(field),
    cropImageDataUrl: await encodeJpegDataUrl(writingOnly),
  };
  if (field.fieldType === 'signature') {
    return {
      kind: 'finished',
      field: {
        ...croppedField,
        value: '',
        confidence: CERTAIN,
        status: isWrittenIn ? 'confirmed' : 'empty',
        readings: [],
        readDurationMs: 0,
      },
    };
  }
  if (!isWrittenIn) {
    return {
      kind: 'finished',
      field: {
        ...croppedField,
        value: '',
        confidence: CERTAIN,
        status: 'empty',
        readings: [],
        readDurationMs: 0,
      },
    };
  }
  const linesKeptCrop = erasePrintedInk(
    crops.filledCrop,
    cropBox(printedTextOnly, field.box, FIELD_CROP_MARGIN_PX),
  );
  return {
    kind: 'toRead',
    field,
    croppedField,
    crops,
    writingOnly,
    linesKeptCrop,
    isCombField: hasCombCells(crops.blankCrop),
    writingLineBands: findWritingLineBands(crops.blankCrop),
  };
};

/** The lines of writing found by the engine that split the crop into lines, if one did. */
const addWritingLines = (field: ExtractedField, readings: readonly Reading[]): ExtractedField => {
  const writingLines = readings.find((reading) => reading.writingLines !== undefined)?.writingLines;
  return writingLines === undefined ? field : { ...field, writingLines };
};

const readWrittenField = async (
  {
    field,
    croppedField,
    crops,
    writingOnly,
    linesKeptCrop,
    isCombField,
    writingLineBands,
  }: FieldToRead,
  {
    reader,
    today,
    format,
  }: Pick<FieldSources, 'reader' | 'today'> & {
    format: FormatRule | undefined;
  },
): Promise<ExtractedField> => {
  const formattedField = { fieldType: field.fieldType, format };
  const checkFormat = (text: string): FormatCheck =>
    checkFieldFormat(stripLeadingLabel(text, field.label), formattedField, today);
  const reading = await reader.readField(writingOnly, field.fieldType, {
    linesKeptCrop,
    format,
    isCombField,
    writingLineBands,
  });
  const { value, problem } = checkFormat(reading.value);
  // A line through the writing may be a correction, which a person must check was the signer's.
  const needsReview = value === '' || problem !== undefined || hasStrikeThroughLine(crops);
  const readField: ExtractedField = {
    ...croppedField,
    value,
    confidence: roundToDecimals(reading.confidence, CONFIDENCE_DECIMALS),
    status: needsReview ? 'review' : reading.status,
    formatProblem: problem,
    readings: reading.readings.map((engineReading) => ({
      engine: engineReading.engine,
      model: engineReading.model,
      fellBackFrom: engineReading.fellBackFrom,
      text: engineReading.text,
      confidence: roundToDecimals(engineReading.confidence, CONFIDENCE_DECIMALS),
    })),
    readDurationMs: reading.readings.reduce(
      (total, engineReading) => total + engineReading.durationMs,
      0,
    ),
  };
  return addWritingLines(readField, reading.readings);
};

const findTickedOptions = (
  field: TemplateField,
  filledArea: FieldArea,
  blankForm: Raster,
): ChoiceOption[] =>
  field.options.filter((option) =>
    hasAddedInk(
      cropFieldArea(filledArea, option.box, FIELD_CROP_MARGIN_PX),
      cropBox(blankForm, option.box, FIELD_CROP_MARGIN_PX),
    ),
  );

/** More than one tick usually means a correction or a mistake, so a person should check it. */
const choiceStatus = (chosenCount: number): FieldStatus => {
  if (chosenCount === 0) {
    return 'empty';
  }
  if (chosenCount === 1) {
    return 'confirmed';
  }
  return 'review';
};
