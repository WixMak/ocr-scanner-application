import type {
  ExtractedField,
  ExtractionProgressEvent,
  FieldStatus,
  FormatProblem,
  PendingField,
  ResultPage,
} from '../../api/schemas';
import type { DisplayStatus } from '../../components/StatusBadge';
import type { FieldCount } from './workflowStages';

export type EditedValues = Readonly<Record<string, string>>;

/** A form being read: every field to read in template order, and those read so far by id. */
export type ExtractionProgress = {
  templateId: string;
  templateName: string;
  pages: ResultPage[];
  fieldsToRead: PendingField[];
  readFields: Readonly<Record<string, ExtractedField>>;
  /** Null until every field has been read. */
  durationMs: number | null;
};

export type ExtractedFieldView = ExtractedField & {
  displayValue: string;
  displayStatus: DisplayStatus;
};

export type PendingFieldView = PendingField & { displayStatus: 'reading' };

export type ResultFieldView = ExtractedFieldView | PendingFieldView;

export type ExtractionJson = {
  templateId: string;
  templateName: string;
  durationMs: number;
  values: Record<string, string>;
  fields: {
    key: string;
    label: string;
    value: string;
    status: DisplayStatus;
    formatProblem: FormatProblem | null;
    confidence: number;
    readDurationMs: number;
  }[];
};

type FinishedExtraction = Pick<ExtractionJson, 'templateId' | 'templateName' | 'durationMs'>;

/** Steps are tracked apart, in `workflowStages`; the server sends `started` before any field. */
export const applyExtractionEvent = (
  progress: ExtractionProgress | null,
  event: ExtractionProgressEvent,
): ExtractionProgress | null => {
  if (event.kind === 'started') {
    return {
      templateId: event.templateId,
      templateName: event.templateName,
      pages: event.pages,
      fieldsToRead: event.fields,
      readFields: {},
      durationMs: null,
    };
  }
  if (progress === null || event.kind === 'step') {
    return progress;
  }
  if (event.kind === 'field') {
    return { ...progress, readFields: { ...progress.readFields, [event.field.fieldId]: event.field } };
  }
  return { ...progress, durationMs: event.durationMs };
};

/** How many fields have been read so far, out of all to read; null before the server says. */
export const countFieldsRead = (progress: ExtractionProgress | null): FieldCount | null =>
  progress === null
    ? null
    : { read: Object.keys(progress.readFields).length, total: progress.fieldsToRead.length };

/** Once someone edits a value, the problem with the value as read no longer applies. */
export const formatProblemToShow = (field: ExtractedFieldView): FormatProblem | undefined =>
  field.displayStatus === 'edited' ? undefined : field.formatProblem;

export const isReadFieldView = (field: ResultFieldView): field is ExtractedFieldView =>
  field.displayStatus !== 'reading';

const toReadFieldView = (field: ExtractedField, editedValues: EditedValues): ExtractedFieldView => {
  const editedValue = editedValues[field.fieldId];
  const isEdited = editedValue !== undefined && editedValue !== field.value;
  return {
    ...field,
    displayValue: isEdited ? editedValue : field.value,
    displayStatus: isEdited ? 'edited' : field.status,
  };
};

export const toFieldViews = (
  progress: ExtractionProgress,
  editedValues: EditedValues,
): ResultFieldView[] =>
  progress.fieldsToRead.map((pendingField) => {
    const readField = progress.readFields[pendingField.fieldId];
    if (readField === undefined) {
      return { ...pendingField, displayStatus: 'reading' };
    }
    return toReadFieldView(readField, editedValues);
  });

export const buildExtractionJson = (
  extraction: FinishedExtraction,
  fieldViews: ExtractedFieldView[],
): ExtractionJson => ({
  templateId: extraction.templateId,
  templateName: extraction.templateName,
  durationMs: extraction.durationMs,
  values: Object.fromEntries(fieldViews.map((field) => [field.key, field.displayValue])),
  fields: fieldViews.map((field) => ({
    key: field.key,
    label: field.label,
    value: field.displayValue,
    status: field.displayStatus,
    formatProblem: formatProblemToShow(field) ?? null,
    confidence: field.confidence,
    readDurationMs: field.readDurationMs,
  })),
});

export const countByStatus = (fields: ExtractedField[]): Record<FieldStatus, number> => {
  const counts: Record<FieldStatus, number> = { confirmed: 0, review: 0, empty: 0 };
  fields.forEach((field) => {
    counts[field.status] += 1;
  });
  return counts;
};

/** Signatures are only checked for ink, so they show whether the box was signed, not a value. */
export const signatureStateKey = (field: ExtractedField): 'result.signed' | 'result.notSigned' =>
  field.status === 'empty' ? 'result.notSigned' : 'result.signed';

/** The short name shown for the model an engine reads with, such as `comb-cell-model`. */
export const modelLabelKey = (engine: string): string => `result.modelLabels.${engine}`;

export const extractedValueInputId = (fieldId: string): string => `extracted-value-${fieldId}`;
