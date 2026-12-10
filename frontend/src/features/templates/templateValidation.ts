import type { DigitsFormFormat, FormFormat, TemplateField } from '../../api/schemas';

export const FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]*$/;
export const FIELD_KEY_MAX_LENGTH = 64;
export const FIELD_LABEL_MAX_LENGTH = 200;
export const TEMPLATE_NAME_MAX_LENGTH = 120;
export const FORMAT_NAME_MAX_LENGTH = 120;
export const FORMAT_PATTERN_MAX_LENGTH = 64;
const WHITESPACE = /\s/;

export type FieldKeyProblem = 'required' | 'invalid' | 'duplicate';

export type FormFormatProblem = 'nameRequired' | 'patternRequired' | 'patternHasSpaces' | 'digitLengths';

/** What to flag on one field once someone has tried to save. */
export type FieldProblems = {
  key: FieldKeyProblem | undefined;
};

export type TemplateValidation = {
  isNameMissing: boolean;
  keyProblems: Map<string, FieldKeyProblem>;
  /** Each form format with something to fix, by its id. */
  formFormatProblems: Map<string, FormFormatProblem[]>;
};

const findKeyProblem = (key: string, keyCounts: Map<string, number>): FieldKeyProblem | null => {
  if (!key) {
    return 'required';
  }
  if (!FIELD_KEY_PATTERN.test(key)) {
    return 'invalid';
  }
  return (keyCounts.get(key) ?? 0) > 1 ? 'duplicate' : null;
};

export const hasDigitLengthsTheWrongWayRound = ({
  minLength,
  maxLength,
}: DigitsFormFormat): boolean =>
  minLength !== undefined && maxLength !== undefined && minLength > maxLength;

const findPatternProblem = (pattern: string): FormFormatProblem | null => {
  if (pattern === '') {
    return 'patternRequired';
  }
  return WHITESPACE.test(pattern) ? 'patternHasSpaces' : null;
};

const findRuleProblem = (formFormat: FormFormat): FormFormatProblem | null => {
  if (formFormat.kind === 'pattern') {
    return findPatternProblem(formFormat.pattern);
  }
  if (formFormat.kind === 'digits' && hasDigitLengthsTheWrongWayRound(formFormat)) {
    return 'digitLengths';
  }
  return null;
};

const findFormFormatProblems = (formFormat: FormFormat): FormFormatProblem[] => {
  const nameProblem: FormFormatProblem | null =
    formFormat.name.trim() === '' ? 'nameRequired' : null;
  return [nameProblem, findRuleProblem(formFormat)].filter((problem) => problem !== null);
};

const countKeys = (fields: TemplateField[]): Map<string, number> => {
  const keyCounts = new Map<string, number>();
  fields.forEach((field) => keyCounts.set(field.key, (keyCounts.get(field.key) ?? 0) + 1));
  return keyCounts;
};

const findAllFormFormatProblems = (
  formFormats: readonly FormFormat[],
): Map<string, FormFormatProblem[]> => {
  const formFormatProblems = new Map<string, FormFormatProblem[]>();
  formFormats.forEach((formFormat) => {
    const problems = findFormFormatProblems(formFormat);
    if (problems.length > 0) {
      formFormatProblems.set(formFormat.id, problems);
    }
  });
  return formFormatProblems;
};

export const validateTemplate = (
  name: string,
  fields: TemplateField[],
  formFormats: readonly FormFormat[],
): TemplateValidation => {
  const keyCounts = countKeys(fields);
  const keyProblems = new Map<string, FieldKeyProblem>();
  fields.forEach((field) => {
    const problem = findKeyProblem(field.key, keyCounts);
    if (problem) {
      keyProblems.set(field.id, problem);
    }
  });
  return {
    isNameMissing: name.trim() === '',
    keyProblems,
    formFormatProblems: findAllFormFormatProblems(formFormats),
  };
};

export const isTemplateValid = (validation: TemplateValidation): boolean =>
  !validation.isNameMissing &&
  validation.keyProblems.size === 0 &&
  validation.formFormatProblems.size === 0;

export const suggestUnusedKey = (fields: TemplateField[]): string => {
  const usedKeys = new Set(fields.map((field) => field.key));
  let number = fields.length + 1;
  while (usedKeys.has(`field${number}`)) {
    number += 1;
  }
  return `field${number}`;
};
