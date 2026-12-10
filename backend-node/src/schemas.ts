import { z } from 'zod';

export const FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]*$/;
export const FIELD_KEY_MAX_LENGTH = 64;
export const FIELD_LABEL_MAX_LENGTH = 200;
export const TEMPLATE_NAME_MAX_LENGTH = 120;
const ID_MAX_LENGTH = 64;

export const FIELD_TYPES = ['text', 'number', 'date', 'choice', 'signature'] as const;
export const FIELD_STATUSES = ['confirmed', 'review', 'empty'] as const;

export const FORMAT_PROBLEMS = [
  'invalidHkid',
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

const hkidFormatSchema = z.object({ kind: z.literal('hkid') });
const digitsFormatSchema = z.object({
  kind: z.literal('digits'),
  minLength: z.number().int().positive().optional(),
  maxLength: z.number().int().positive().optional(),
});
const recentDateFormatSchema = z.object({ kind: z.literal('recentDate') });

/** What a field's value must look like; a value that does not is sent for review, never changed. */
export const fixedFieldFormatSchema = z.discriminatedUnion('kind', [
  hkidFormatSchema,
  digitsFormatSchema,
  recentDateFormatSchema,
]);

/**
 * A fixed format, or one that depends on which option is ticked in a choice field, such as a
 * document number that is an HKID only when "HKID Card" is ticked. Options without a format,
 * and choices with no option or several ticked, leave the value unchecked.
 */
export const fieldFormatSchema = z.discriminatedUnion('kind', [
  hkidFormatSchema,
  digitsFormatSchema,
  recentDateFormatSchema,
  z.object({
    kind: z.literal('followsChoice'),
    choiceFieldId: z.string().min(1).max(ID_MAX_LENGTH),
    formatsByOption: z.record(z.string(), fixedFieldFormatSchema),
  }),
]);

export type FixedFieldFormat = z.infer<typeof fixedFieldFormatSchema>;
export type FieldFormat = z.infer<typeof fieldFormatSchema>;
export type FixedFieldFormatKind = FixedFieldFormat['kind'];

/** Which fixed formats suit which field types; choice and signature fields have no value. */
export const FORMATS_BY_FIELD_TYPE: Readonly<Record<FieldType, readonly FixedFieldFormatKind[]>> = {
  text: ['hkid', 'digits'],
  number: ['digits'],
  date: ['recentDate'],
  choice: [],
  signature: [],
};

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
      if (!FORMATS_BY_FIELD_TYPE[field.fieldType].includes(format.kind)) {
        context.addIssue({
          code: 'custom',
          message: `A ${field.fieldType} field cannot have the ${format.kind} format`,
        });
      }
      if (format.kind === 'digits' && hasLengthsTheWrongWayRound(format)) {
        context.addIssue({ code: 'custom', message: 'The minimum length is above the maximum' });
      }
    });
    const canHaveFormat = FORMATS_BY_FIELD_TYPE[field.fieldType].length > 0;
    if (field.format?.kind === 'followsChoice' && !canHaveFormat) {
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

const templateFieldsInputShape = {
  name: z.string().min(1).max(TEMPLATE_NAME_MAX_LENGTH),
  fields: z
    .array(templateFieldSchema)
    .refine(hasUniqueKeys, 'Field keys must be unique')
    .refine(followsOnlyChoiceFields, 'A format can only follow a choice field of this template'),
};

export const templateCreateSchema = z.object({ ...templateFieldsInputShape, draftId: z.string() });
export const templateUpdateSchema = z.object(templateFieldsInputShape);

export const templateSchema = z.object({
  id: z.string(),
  name: z.string(),
  pages: z.array(pageSizeSchema),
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
