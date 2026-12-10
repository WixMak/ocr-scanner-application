import {
  COMMON_FORMATS_BY_FIELD_TYPE,
  FORM_FORMAT_KINDS_BY_FIELD_TYPE,
  type FieldFormat,
  type FieldType,
  type FixedFieldFormat,
  type FormFormat,
  type FormFormatKind,
  type TemplateField,
} from '../../api/schemas';

/** Choice and signature fields have no value to check, so they get no format. */
export const canHaveFormat = (fieldType: FieldType): boolean =>
  COMMON_FORMATS_BY_FIELD_TYPE[fieldType].length > 0 ||
  FORM_FORMAT_KINDS_BY_FIELD_TYPE[fieldType].length > 0;

/** The form's own formats of a kind the field type suits. */
export const formFormatsSuiting = (
  fieldType: FieldType,
  formFormats: readonly FormFormat[],
): FormFormat[] =>
  formFormats.filter((formFormat) =>
    FORM_FORMAT_KINDS_BY_FIELD_TYPE[fieldType].includes(formFormat.kind),
  );

const suitsType = (
  format: FixedFieldFormat,
  fieldType: FieldType,
  formFormats: readonly FormFormat[],
): boolean => {
  if (format.kind === 'common') {
    return COMMON_FORMATS_BY_FIELD_TYPE[fieldType].includes(format.name);
  }
  return formFormatsSuiting(fieldType, formFormats).some(
    (formFormat) => formFormat.id === format.formFormatId,
  );
};

/** A format following a choice keeps its link, but only the option formats the type suits. */
const formatSuitingType = (
  format: FieldFormat | undefined,
  fieldType: FieldType,
  formFormats: readonly FormFormat[],
): FieldFormat | undefined => {
  if (format === undefined || !canHaveFormat(fieldType)) {
    return undefined;
  }
  if (format.kind !== 'followsChoice') {
    return suitsType(format, fieldType, formFormats) ? format : undefined;
  }
  const suitingOptionFormats = Object.entries(format.formatsByOption).filter(([, optionFormat]) =>
    suitsType(optionFormat, fieldType, formFormats),
  );
  return { ...format, formatsByOption: Object.fromEntries(suitingOptionFormats) };
};

/**
 * Drops each format a field can no longer have: one following a choice field that was removed or
 * is no longer a choice, one the field's type does not suit, and a form format that was removed.
 */
export const keepFormatsValid = (
  fields: readonly TemplateField[],
  formFormats: readonly FormFormat[],
): TemplateField[] => {
  const choiceFieldIds = new Set(
    fields.filter((field) => field.fieldType === 'choice').map((field) => field.id),
  );
  return fields.map((field) => {
    const { format } = field;
    if (format?.kind === 'followsChoice' && !choiceFieldIds.has(format.choiceFieldId)) {
      return { ...field, format: undefined };
    }
    return { ...field, format: formatSuitingType(format, field.fieldType, formFormats) };
  });
};

/** A form format of the kind given, keeping its id and name, with the kind's starting rule. */
export const createFormFormat = (
  kind: FormFormatKind,
  { id, name }: Pick<FormFormat, 'id' | 'name'>,
): FormFormat => {
  if (kind === 'pattern') {
    return { id, name, kind, pattern: '' };
  }
  if (kind === 'digits') {
    return { id, name, kind };
  }
  return { id, name, kind, allowsFutureDates: false };
};
