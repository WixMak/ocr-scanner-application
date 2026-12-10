import { z } from 'zod';

export const FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]*$/;
export const FIELD_KEY_MAX_LENGTH = 64;
export const FIELD_LABEL_MAX_LENGTH = 200;
export const TEMPLATE_NAME_MAX_LENGTH = 120;
const ID_MAX_LENGTH = 64;
export const FORMAT_NAME_MAX_LENGTH = 120;
export const FORMAT_PATTERN_MAX_LENGTH = 64;
/** A pattern is written without spaces, as gaps the reader leaves between characters are removed. */
export const FORMAT_PATTERN_PATTERN = /^\S+$/;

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

const idSchema = z.string().min(1).max(ID_MAX_LENGTH);

const commonFormatSchema = z.object({ kind: z.literal('common'), name: commonFormatNameSchema });
const formFormatReferenceSchema = z.object({ kind: z.literal('form'), formFormatId: idSchema });

/**
 * What a field's value must look like: a common format, or one of its template's own formats.
 * A value that does not fit is sent for review, never changed.
 */
export const fixedFieldFormatSchema = z.discriminatedUnion('kind', [
  commonFormatSchema,
  formFormatReferenceSchema,
]);

/**
 * A fixed format, or one that depends on which option is ticked in a choice field, such as a
 * document number that is an HKID only when "HKID Card" is ticked. Options without a format,
 * and choices with no option or several ticked, leave the value unchecked.
 */
export const fieldFormatSchema = z.discriminatedUnion('kind', [
  commonFormatSchema,
  formFormatReferenceSchema,
  z.object({
    kind: z.literal('followsChoice'),
    choiceFieldId: idSchema,
    formatsByOption: z.record(z.string(), fixedFieldFormatSchema),
  }),
]);

const formFormatBase = {
  id: idSchema,
  name: z.string().trim().min(1).max(FORMAT_NAME_MAX_LENGTH),
};

/** A form's own format, which its fields refer to by id so that several can share one rule. */
export const formFormatSchema = z.discriminatedUnion('kind', [
  z.object({
    ...formFormatBase,
    kind: z.literal('pattern'),
    pattern: z.string().regex(FORMAT_PATTERN_PATTERN).max(FORMAT_PATTERN_MAX_LENGTH),
  }),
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

export type CommonFormatName = z.infer<typeof commonFormatNameSchema>;
export type CommonFormat = z.infer<typeof commonFormatSchema>;
export type FixedFieldFormat = z.infer<typeof fixedFieldFormatSchema>;
export type FieldFormat = z.infer<typeof fieldFormatSchema>;
export type FormFormat = z.infer<typeof formFormatSchema>;
export type FormFormatKind = FormFormat['kind'];
/** The rule a value is checked against once its field's format is looked up. */
export type FormatRule = CommonFormat | FormFormat;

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

const canHaveFormat = (fieldType: FieldType): boolean =>
  COMMON_FORMATS_BY_FIELD_TYPE[fieldType].length > 0 ||
  FORM_FORMAT_KINDS_BY_FIELD_TYPE[fieldType].length > 0;

export const boundingBoxSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

export const pageSizeSchema = z.object({
  imageWidth: z.number().int(),
  imageHeight: z.number().int(),
});

export const choiceOptionSchema = z.object({
  id: z.string().min(1).max(ID_MAX_LENGTH),
  label: z.string().max(FIELD_LABEL_MAX_LENGTH),
  box: boundingBoxSchema,
});

export const templateFieldSchema = z
  .object({
    id: z.string().min(1).max(ID_MAX_LENGTH),
    key: z.string().regex(FIELD_KEY_PATTERN).max(FIELD_KEY_MAX_LENGTH),
    label: z.string().max(FIELD_LABEL_MAX_LENGTH),
    fieldType: fieldTypeSchema,
    pageIndex: z.number().int().nonnegative(),
    box: boundingBoxSchema,
    options: z.array(choiceOptionSchema).default([]),
    format: fieldFormatSchema.optional(),
  })
  .superRefine((field, context) => {
    const isChoice = field.fieldType === 'choice';
    if (isChoice && field.options.length === 0) {
      context.addIssue({ code: 'custom', message: 'A choice field needs at least one option' });
    }
    if (!isChoice && field.options.length > 0) {
      context.addIssue({ code: 'custom', message: 'Only choice fields can have options' });
    }
    fixedFormatsOf(field.format).forEach((format) => {
      const suitsType =
        format.kind !== 'common' ||
        COMMON_FORMATS_BY_FIELD_TYPE[field.fieldType].includes(format.name);
      if (!suitsType) {
        context.addIssue({
          code: 'custom',
          message: `A ${field.fieldType} field cannot have the ${format.name} format`,
        });
      }
    });
    if (field.format?.kind === 'followsChoice' && !canHaveFormat(field.fieldType)) {
      context.addIssue({
        code: 'custom',
        message: `A ${field.fieldType} field cannot have a format that follows a choice`,
      });
    }
  });

/** The fixed format, or every format a field may take from the choice it follows. */
const fixedFormatsOf = (format: FieldFormat | undefined): FixedFieldFormat[] => {
  if (format === undefined) {
    return [];
  }
  return format.kind === 'followsChoice' ? Object.values(format.formatsByOption) : [format];
};

const hasLengthsTheWrongWayRound = ({
  minLength,
  maxLength,
}: {
  minLength?: number;
  maxLength?: number;
}): boolean => minLength !== undefined && maxLength !== undefined && minLength > maxLength;

const hasDigitLengthsInOrder = (formats: readonly FormFormat[]): boolean =>
  formats.every((format) => format.kind !== 'digits' || !hasLengthsTheWrongWayRound(format));

const hasUniqueIds = (formats: readonly FormFormat[]): boolean =>
  new Set(formats.map((format) => format.id)).size === formats.length;

const hasUniqueKeys = (fields: readonly { key: string }[]): boolean =>
  new Set(fields.map((field) => field.key)).size === fields.length;

/** A format can only follow a choice field of the same template. */
const followsOnlyChoiceFields = (fields: readonly TemplateField[]): boolean => {
  const choiceFieldIds = new Set(
    fields.filter((field) => field.fieldType === 'choice').map((field) => field.id),
  );
  return fields.every(
    (field) =>
      field.format?.kind !== 'followsChoice' || choiceFieldIds.has(field.format.choiceFieldId),
  );
};

/** A field can only use a form format of its own template, of a kind that suits its type. */
const checkFormFormatReferences = (
  { fields, formats = [] }: { fields: readonly TemplateField[]; formats?: readonly FormFormat[] },
  context: z.RefinementCtx,
): void => {
  const formatsById = new Map(formats.map((format) => [format.id, format]));
  fields.forEach((field) => {
    fixedFormatsOf(field.format).forEach((format) => {
      if (format.kind !== 'form') {
        return;
      }
      const formFormat = formatsById.get(format.formFormatId);
      if (formFormat === undefined) {
        context.addIssue({
          code: 'custom',
          message: `${field.key} uses a format that is not one of this template's formats`,
        });
        return;
      }
      if (!FORM_FORMAT_KINDS_BY_FIELD_TYPE[field.fieldType].includes(formFormat.kind)) {
        context.addIssue({
          code: 'custom',
          message: `A ${field.fieldType} field cannot have the ${formFormat.kind} format`,
        });
      }
    });
  });
};

const templateFieldsInputShape = {
  name: z.string().min(1).max(TEMPLATE_NAME_MAX_LENGTH),
  /** Left out by callers from before form formats, for a template without any. */
  formats: z
    .array(formFormatSchema)
    .refine(hasUniqueIds, 'Format ids must be unique')
    .refine(hasDigitLengthsInOrder, 'The minimum length is above the maximum')
    .optional(),
  fields: z
    .array(templateFieldSchema)
    .refine(hasUniqueKeys, 'Field keys must be unique')
    .refine(followsOnlyChoiceFields, 'A format can only follow a choice field of this template'),
};

export const templateCreateSchema = z
  .object({ ...templateFieldsInputShape, draftId: z.string() })
  .superRefine(checkFormFormatReferences);
export const templateUpdateSchema = z
  .object(templateFieldsInputShape)
  .superRefine(checkFormFormatReferences);

export const templateSchema = z.object({
  id: z.string(),
  name: z.string(),
  pages: z.array(pageSizeSchema),
  /** Templates saved before form formats had none. */
  formats: z.array(formFormatSchema).default([]),
  fields: z.array(templateFieldSchema),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});

export type FieldType = z.infer<typeof fieldTypeSchema>;
export type FormatProblem = (typeof FORMAT_PROBLEMS)[number];
export type FieldStatus = z.infer<typeof fieldStatusSchema>;
export type BoundingBox = z.infer<typeof boundingBoxSchema>;
export type PageSize = z.infer<typeof pageSizeSchema>;
export type ChoiceOption = z.infer<typeof choiceOptionSchema>;
export type TemplateField = z.infer<typeof templateFieldSchema>;
export type TemplateCreate = z.infer<typeof templateCreateSchema>;
export type TemplateUpdate = z.infer<typeof templateUpdateSchema>;
export type Template = z.infer<typeof templateSchema>;

export type TemplateDraft = {
  draftId: string;
  pages: PageSize[];
  fields: TemplateField[];
};

export type TemplateSummary = {
  id: string;
  name: string;
  fieldCount: number;
  updatedAt: string;
};

export type EngineReading = {
  engine: string;
  model: string;
  fellBackFrom?: string;
  text: string;
  confidence: number;
};

export const BOX_STATES = ['empty', 'normal', 'struck', 'slash'] as const;
export const BOX_SCRIPTS = ['digits', 'english', 'chinese', 'mixed'] as const;
export const TICK_STATES = ['empty', 'ticked', 'cancelled'] as const;

export type BoxState = (typeof BOX_STATES)[number];
export type BoxScript = (typeof BOX_SCRIPTS)[number];
export type TickState = (typeof TICK_STATES)[number];

/** One of the box classifier's answers, with its calibrated probability. */
export type HeadResult<Label extends string> = { label: Label; confidence: number };

/** What the box classifier saw in a field. It is shown beside the value and changes nothing. */
export type BoxCheck =
  | { kind: 'written'; state: HeadResult<BoxState>; script: HeadResult<BoxScript> }
  | { kind: 'choice'; options: { optionId: string; label: string; tick: HeadResult<TickState> }[] };

/** Which lines the reader split a field into: the detection model's, the blank form's ruled lines, or none. */
export type WritingLineSource = 'detection' | 'ruledLines' | 'none';

/** An area of a field's crop in crop pixels; bottom and right are exclusive. */
export type CropArea = { top: number; bottom: number; left: number; right: number };

/** Rows of a field's crop; bottom is exclusive. */
export type CropRows = { top: number; bottom: number };

/** How the reader found the lines of writing in a field. It is shown for checking and changes nothing. */
export type WritingLines = {
  source: WritingLineSource;
  /** The size of the crop the lines were found in, which is the field's `cropImageDataUrl`. */
  cropWidth: number;
  cropHeight: number;
  /** Where the detection model found text; empty when it did not run or found none. */
  textRegions: CropArea[];
  /** The rows of each line the reader was given, top to bottom. */
  lines: CropRows[];
};

export type ExtractedField = {
  fieldId: string;
  key: string;
  label: string;
  fieldType: FieldType;
  pageIndex: number;
  box: BoundingBox;
  /** The crop the field was read from, with the blank form's print erased; tick boxes for a choice. */
  cropImageDataUrl: string;
  value: string;
  confidence: number;
  status: FieldStatus;
  /** Why the value does not fit the field's format; such a field is always sent for review. */
  formatProblem?: FormatProblem;
  readings: EngineReading[];
  readDurationMs: number;
  /** Left out when the box classifier could not be loaded. */
  boxCheck?: BoxCheck;
  /** Left out when the field was not read by the PaddleOCR model, such as a comb, tick box or signature. */
  writingLines?: WritingLines;
};

/** A field still to be read: where it is on the form, without a value yet. */
export type PendingField = Pick<
  ExtractedField,
  'fieldId' | 'key' | 'label' | 'fieldType' | 'pageIndex' | 'box'
>;

/** The page before and after it was turned level, and by how much, for checking during development. */
export type StraighteningPreview = {
  uploadedImageDataUrl: string;
  /** The page once turned level, before it is lined up with the template. */
  straightenedImageDataUrl: string;
  tiltDegrees: number;
};

export type ResultPage = {
  pageIndex: number;
  scanPageNumber: number;
  imageDataUrl: string;
  imageWidth: number;
  imageHeight: number;
  isAligned: boolean;
  straighteningPreview?: StraighteningPreview;
};

export type ExtractionResult = {
  templateId: string;
  templateName: string;
  pages: ResultPage[];
  values: Record<string, string>;
  fields: ExtractedField[];
  durationMs: number;
};

/** The work on a scan after its pages are loaded, in the order it is done. */
export const EXTRACTION_STEPS = [
  'straightening',
  'matchingPages',
  'liningUp',
  'checkingBoxes',
  'readingFields',
] as const;

export type ExtractionStep = (typeof EXTRACTION_STEPS)[number];

/** Sent one per line while a form is extracted, so values can be shown as soon as they are read. */
export type ExtractionEvent =
  | { kind: 'step'; step: ExtractionStep }
  | {
      kind: 'started';
      templateId: string;
      templateName: string;
      pages: ResultPage[];
      fields: PendingField[];
    }
  | { kind: 'field'; field: ExtractedField }
  | { kind: 'finished'; durationMs: number }
  | { kind: 'failed'; status: number; error: ErrorResponse };

export type EngineAvailability = {
  model: string;
  isAvailable: boolean;
};

export type HealthStatus = {
  readingModel: EngineAvailability;
};

export type ErrorResponse = {
  code: string;
  message: string;
  pageNumbers?: number[];
};
