import {
  commonFormatNameSchema,
  type CommonFormatName,
  type FixedFieldFormat,
} from '../../api/schemas';

export const NO_FORMAT = 'none';
const COMMON_FORMAT_PREFIX = 'common:';
const FORM_FORMAT_PREFIX = 'form:';
export const FOLLOWS_CHOICE_PREFIX = 'follows:';

export const followsChoiceSelectValue = (choiceFieldId: string): string =>
  `${FOLLOWS_CHOICE_PREFIX}${choiceFieldId}`;

export const commonFormatSelectValue = (name: CommonFormatName): string =>
  `${COMMON_FORMAT_PREFIX}${name}`;

export const formFormatSelectValue = (formFormatId: string): string =>
  `${FORM_FORMAT_PREFIX}${formFormatId}`;

/** The value of a format select for a common format, a form format or none. */
export const toFixedFormatSelectValue = (format: FixedFieldFormat | undefined): string => {
  if (format === undefined) {
    return NO_FORMAT;
  }
  return format.kind === 'common'
    ? commonFormatSelectValue(format.name)
    : formFormatSelectValue(format.formFormatId);
};

/** The common or form format a select value stands for, or none for any other value. */
export const parseFixedFormatSelectValue = (selectValue: string): FixedFieldFormat | undefined => {
  if (selectValue.startsWith(FORM_FORMAT_PREFIX)) {
    return { kind: 'form', formFormatId: selectValue.slice(FORM_FORMAT_PREFIX.length) };
  }
  if (!selectValue.startsWith(COMMON_FORMAT_PREFIX)) {
    return undefined;
  }
  const parsed = commonFormatNameSchema.safeParse(selectValue.slice(COMMON_FORMAT_PREFIX.length));
  return parsed.success ? { kind: 'common', name: parsed.data } : undefined;
};
