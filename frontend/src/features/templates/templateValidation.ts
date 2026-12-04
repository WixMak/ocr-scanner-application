import type { DigitsFormat, FieldFormat, FixedFieldFormat, TemplateField } from '../../api/schemas';

export const FIELD_KEY_PATTERN = /^[a-z][a-zA-Z0-9_]*$/;
export const FIELD_KEY_MAX_LENGTH = 64;
export const FIELD_LABEL_MAX_LENGTH = 200;
export const TEMPLATE_NAME_MAX_LENGTH = 120;

export type FieldKeyProblem = 'required' | 'invalid' | 'duplicate';

/** What to flag on one field once someone has tried to save. */
export type FieldProblems = {
  key: FieldKeyProblem | undefined;
  hasWrongDigitLengths: boolean;
};

export type TemplateValidation = {
  isNameMissing: boolean;
  keyProblems: Map<string, FieldKeyProblem>;
  /** Fields whose minimum number of digits is above their maximum. */
  digitLengthProblemFieldIds: Set<string>;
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

export const hasDigitLengthsTheWrongWayRound = ({ minLength, maxLength }: DigitsFormat): boolean =>
  minLength !== undefined && maxLength !== undefined && minLength > maxLength;

/** The fixed format, or every format a field may take from the choice it follows. */
const fixedFormatsOf = (format: FieldFormat | undefined): FixedFieldFormat[] => {
  if (format === undefined) {
    return [];
  }
  return format.kind === 'followsChoice' ? Object.values(format.formatsByOption) : [format];
};

const hasAnyDigitLengthsTheWrongWayRound = ({ format }: TemplateField): boolean =>
  fixedFormatsOf(format).some(
    (fixedFormat) => fixedFormat.kind === 'digits' && hasDigitLengthsTheWrongWayRound(fixedFormat),
  );

const countKeys = (fields: TemplateField[]): Map<string, number> => {
  const keyCounts = new Map<string, number>();
  fields.forEach((field) => keyCounts.set(field.key, (keyCounts.get(field.key) ?? 0) + 1));
  return keyCounts;
};

export const validateTemplate = (name: string, fields: TemplateField[]): TemplateValidation => {
  const keyCounts = countKeys(fields);
  const keyProblems = new Map<string, FieldKeyProblem>();
  fields.forEach((field) => {
    const problem = findKeyProblem(field.key, keyCounts);
    if (problem) {
      keyProblems.set(field.id, problem);
    }
  });
  const digitLengthProblemFieldIds = new Set(
    fields.filter(hasAnyDigitLengthsTheWrongWayRound).map((field) => field.id),
  );
  return { isNameMissing: name.trim() === '', keyProblems, digitLengthProblemFieldIds };
};

export const isTemplateValid = (validation: TemplateValidation): boolean =>
  !validation.isNameMissing &&
  validation.keyProblems.size === 0 &&
  validation.digitLengthProblemFieldIds.size === 0;

export const suggestUnusedKey = (fields: TemplateField[]): string => {
  const usedKeys = new Set(fields.map((field) => field.key));
  let number = fields.length + 1;
  while (usedKeys.has(`field${number}`)) {
    number += 1;
  }
  return `field${number}`;
};
