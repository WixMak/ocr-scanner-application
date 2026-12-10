import { z } from 'zod';

export const FIELD_TYPES = ['text', 'number', 'date', 'choice', 'signature'] as const;
export const FIELD_STATUSES = ['confirmed', 'review', 'empty'] as const;

/** Built-in formats with one rule for every form, picked by name. */
export const COMMON_FORMAT_NAMES = [
  'digitsOnly',
  'bankNo',
  'branchNo',
  'hkid',
  'idNumber',
  'empfId',
  'empfIdEmployer',
  'empfIdMember',
  'accountNumber',
  'email',
  'hkPhoneNumber',
  'cnPhoneNumber',
  'phoneNumber',
  'referenceNumber',
  'chineseName',
  'englishName',
  'awdId',
  'isceeNo',
] as const;
/** Formats a template defines for its own fields, with the rules set for that form. */
export const FORM_FORMAT_KINDS = ['pattern', 'digits', 'dateWindow'] as const;
export const FORMAT_PROBLEMS = [
  'invalidBankNo',
  'invalidBranchNo',
  'invalidHkid',
  'invalidIdNumber',
  'invalidEmpfId',
  'invalidEmpfIdEmployer',
  'invalidEmpfIdMember',
  'invalidAccountNumber',
  'invalidEmail',
  'invalidHkPhoneNumber',
  'invalidCnPhoneNumber',
  'invalidPhoneNumber',
  'invalidReferenceNumber',
  'invalidChineseName',
  'invalidEnglishName',
  'invalidAwdId',
  'invalidIsceeNo',
  'patternMismatch',
  'notDigits',
  'tooFewDigits',
  'tooManyDigits',
  'invalidDate',
  'guessedDateSeparators',
  'futureDate',
  'oldDate',
] as const;

export const fieldTypeSchema = z.enum(FIELD_TYPES);
export const fieldStatusSchema = z.enum(FIELD_STATUSES);
export const commonFormatNameSchema = z.enum(COMMON_FORMAT_NAMES);
export const formFormatKindSchema = z.enum(FORM_FORMAT_KINDS);
export const formatProblemSchema = z.enum(FORMAT_PROBLEMS);

const commonFormatSchema = z.object({ kind: z.literal('common'), name: commonFormatNameSchema });
const formFormatReferenceSchema = z.object({ kind: z.literal('form'), formFormatId: z.string() });

/**
 * What a field's value must look like: a common format, or one of its template's own formats.
 * A value that does not fit is sent for review.
 */
export const fixedFieldFormatSchema = z.discriminatedUnion('kind', [
  commonFormatSchema,
  formFormatReferenceSchema,
]);

/** A fixed format, or one taken from whichever option is ticked in a choice field. */
export const fieldFormatSchema = z.discriminatedUnion('kind', [
  commonFormatSchema,
  formFormatReferenceSchema,
  z.object({
    kind: z.literal('followsChoice'),
    choiceFieldId: z.string(),
    formatsByOption: z.record(z.string(), fixedFieldFormatSchema),
  }),
]);

const formFormatBase = { id: z.string(), name: z.string() };

/** A form's own format, which its fields refer to by id so that several can share one rule. */
export const formFormatSchema = z.discriminatedUnion('kind', [
  z.object({ ...formFormatBase, kind: z.literal('pattern'), pattern: z.string() }),
  z.object({
    ...formFormatBase,
    kind: z.literal('digits'),
    minLength: z.number().int().positive().optional(),
    maxLength: z.number().int().positive().optional(),
  }),
  z.object({
    ...formFormatBase,
    kind: z.literal('dateWindow'),
    /** Left out for no limit on how old the date may be. */
    maxAgeMonths: z.number().int().positive().optional(),
    allowsFutureDates: z.boolean(),
  }),
]);

export const boundingBoxSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export const pageSizeSchema = z.object({
  imageWidth: z.number().int().positive(),
  imageHeight: z.number().int().positive(),
});

export const choiceOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  box: boundingBoxSchema,
});

export const templateFieldSchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  fieldType: fieldTypeSchema,
  pageIndex: z.number().int().nonnegative(),
  box: boundingBoxSchema,
  options: z.array(choiceOptionSchema),
  format: fieldFormatSchema.optional(),
});

export const templateDraftSchema = z.object({
  draftId: z.string(),
  pages: z.array(pageSizeSchema).min(1),
  fields: z.array(templateFieldSchema),
});

export const templateSchema = z.object({
  id: z.string(),
  name: z.string(),
  pages: z.array(pageSizeSchema).min(1),
  formats: z.array(formFormatSchema),
  fields: z.array(templateFieldSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const templateSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  fieldCount: z.number().int().nonnegative(),
  updatedAt: z.string(),
});

export const engineReadingSchema = z.object({
  engine: z.string(),
  model: z.string(),
  /** The engine that should have read the field but did not answer. */
  fellBackFrom: z.string().optional(),
  text: z.string(),
  confidence: z.number(),
});

const confidenceOf = <Labels extends readonly [string, ...string[]]>(labels: Labels) =>
  z.object({ label: z.enum(labels), confidence: z.number() });

export const BOX_STATES = ['empty', 'normal', 'struck', 'slash'] as const;
export const BOX_SCRIPTS = ['digits', 'english', 'chinese', 'mixed'] as const;
export const TICK_STATES = ['empty', 'ticked', 'cancelled'] as const;

/** What the box classifier saw in a field. It is shown beside the value and changes nothing. */
export const boxCheckSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('written'),
    state: confidenceOf(BOX_STATES),
    script: confidenceOf(BOX_SCRIPTS),
  }),
  z.object({
    kind: z.literal('choice'),
    options: z.array(
      z.object({ optionId: z.string(), label: z.string(), tick: confidenceOf(TICK_STATES) }),
    ),
  }),
]);

export const WRITING_LINE_SOURCES = ['detection', 'ruledLines', 'none'] as const;

const cropRowsSchema = z.object({
  top: z.number().int().nonnegative(),
  bottom: z.number().int().nonnegative(),
});
const cropAreaSchema = cropRowsSchema.extend({
  left: z.number().int().nonnegative(),
  right: z.number().int().nonnegative(),
});

/** How the reader found the lines of writing in a field's crop. It is shown for checking and changes nothing. */
export const writingLinesSchema = z.object({
  source: z.enum(WRITING_LINE_SOURCES),
  cropWidth: z.number().int().positive(),
  cropHeight: z.number().int().positive(),
  textRegions: z.array(cropAreaSchema),
  lines: z.array(cropRowsSchema),
});

export const extractedFieldSchema = z.object({
  fieldId: z.string(),
  key: z.string(),
  label: z.string(),
  fieldType: fieldTypeSchema,
  pageIndex: z.number().int().nonnegative(),
  box: boundingBoxSchema,
  cropImageDataUrl: z.string().startsWith('data:image/'),
  value: z.string(),
  confidence: z.number(),
  status: fieldStatusSchema,
  formatProblem: formatProblemSchema.optional(),
  readings: z.array(engineReadingSchema),
  readDurationMs: z.number().int().nonnegative(),
  boxCheck: boxCheckSchema.optional(),
  writingLines: writingLinesSchema.optional(),
});

export const straighteningPreviewSchema = z.object({
  uploadedImageDataUrl: z.string().startsWith('data:image/'),
  straightenedImageDataUrl: z.string().startsWith('data:image/'),
  tiltDegrees: z.number(),
});

export const resultPageSchema = pageSizeSchema.extend({
  pageIndex: z.number().int().nonnegative(),
  scanPageNumber: z.number().int().positive(),
  imageDataUrl: z.string().startsWith('data:image/'),
  isAligned: z.boolean(),
  straighteningPreview: straighteningPreviewSchema.optional(),
});

/** A field still being read: where it is on the form, without a value yet. */
export const pendingFieldSchema = extractedFieldSchema.pick({
  fieldId: true,
  key: true,
  label: true,
  fieldType: true,
  pageIndex: true,
  box: true,
});

const engineAvailabilitySchema = z.object({
  model: z.string(),
  isAvailable: z.boolean(),
});

export const healthStatusSchema = z.object({
  readingModel: engineAvailabilitySchema,
});

export const apiErrorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  pageNumbers: z.array(z.number().int().positive()).optional(),
});

/** The work on a scan after its pages are loaded, in the order it is done. */
export const EXTRACTION_STEPS = [
  'straightening',
  'matchingPages',
  'liningUp',
  'checkingBoxes',
  'readingFields',
] as const;

/**
 * One line of an extraction stream: each step as it starts, the pages once lined up, each field
 * as it is read, then the end.
 */
export const extractionEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('step'), step: z.enum(EXTRACTION_STEPS) }),
  z.object({
    kind: z.literal('started'),
    templateId: z.string(),
    templateName: z.string(),
    pages: z.array(resultPageSchema).min(1),
    fields: z.array(pendingFieldSchema),
  }),
  z.object({ kind: z.literal('field'), field: extractedFieldSchema }),
  z.object({ kind: z.literal('finished'), durationMs: z.number().int().nonnegative() }),
  z.object({
    kind: z.literal('failed'),
    status: z.number().int(),
    error: apiErrorBodySchema,
  }),
]);

export type FieldType = z.infer<typeof fieldTypeSchema>;
export type FieldStatus = z.infer<typeof fieldStatusSchema>;
export type CommonFormatName = z.infer<typeof commonFormatNameSchema>;
export type FixedFieldFormat = z.infer<typeof fixedFieldFormatSchema>;
export type FieldFormat = z.infer<typeof fieldFormatSchema>;
export type FollowsChoiceFormat = Extract<FieldFormat, { kind: 'followsChoice' }>;
export type FormFormat = z.infer<typeof formFormatSchema>;
export type FormFormatKind = z.infer<typeof formFormatKindSchema>;
export type PatternFormFormat = Extract<FormFormat, { kind: 'pattern' }>;
export type DigitsFormFormat = Extract<FormFormat, { kind: 'digits' }>;
export type DateWindowFormFormat = Extract<FormFormat, { kind: 'dateWindow' }>;
export type FormatProblem = z.infer<typeof formatProblemSchema>;
export type BoundingBox = z.infer<typeof boundingBoxSchema>;
export type PageSize = z.infer<typeof pageSizeSchema>;
export type ChoiceOption = z.infer<typeof choiceOptionSchema>;
export type TemplateField = z.infer<typeof templateFieldSchema>;
export type TemplateDraft = z.infer<typeof templateDraftSchema>;
export type Template = z.infer<typeof templateSchema>;
export type TemplateSummary = z.infer<typeof templateSummarySchema>;
export type ExtractedField = z.infer<typeof extractedFieldSchema>;
export type EngineReading = z.infer<typeof engineReadingSchema>;
export type BoxCheck = z.infer<typeof boxCheckSchema>;
export type WritingLines = z.infer<typeof writingLinesSchema>;
export type ExtractionStep = (typeof EXTRACTION_STEPS)[number];
export type ResultPage = z.infer<typeof resultPageSchema>;
export type StraighteningPreview = z.infer<typeof straighteningPreviewSchema>;
export type PendingField = z.infer<typeof pendingFieldSchema>;
export type ExtractionEvent = z.infer<typeof extractionEventSchema>;
/** What an extraction stream reports while it goes well; a failure is thrown as an `ApiError`. */
export type ExtractionProgressEvent = Exclude<ExtractionEvent, { kind: 'failed' }>;
export type HealthStatus = z.infer<typeof healthStatusSchema>;

export type TemplateInput = Pick<Template, 'name' | 'formats' | 'fields'>;

const DIGIT_ONLY_COMMON_FORMATS = [
  'digitsOnly',
  'bankNo',
  'branchNo',
  'empfId',
  'empfIdEmployer',
  'empfIdMember',
  'accountNumber',
  'hkPhoneNumber',
  'cnPhoneNumber',
  'phoneNumber',
  'isceeNo',
] as const satisfies readonly CommonFormatName[];

/** Which common formats suit which field types; choice and signature fields have no value. */
export const COMMON_FORMATS_BY_FIELD_TYPE: Readonly<
  Record<FieldType, readonly CommonFormatName[]>
> = {
  text: COMMON_FORMAT_NAMES,
  number: DIGIT_ONLY_COMMON_FORMATS,
  date: [],
  choice: [],
  signature: [],
};

/** Which kinds of form format suit which field types. */
export const FORM_FORMAT_KINDS_BY_FIELD_TYPE: Readonly<
  Record<FieldType, readonly FormFormatKind[]>
> = {
  text: ['pattern', 'digits'],
  number: ['pattern', 'digits'],
  date: ['dateWindow'],
  choice: [],
  signature: [],
};
