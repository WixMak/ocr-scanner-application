import dayjs, { type Dayjs } from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import type { FieldType, FixedFieldFormat, FormatProblem } from '../schemas.js';

dayjs.extend(customParseFormat);

const RECENT_DATE_MAX_AGE_MONTHS = 6;
const WHITESPACE = /\s+/g;
const DIGITS_ONLY = /^\d+$/;
const DATE_SEPARATORS = /[.-]/g;
const DATE_SEPARATOR = '/';
/** Day, month and year as written on Hong Kong forms, with or without leading zeros. */
const FORM_DATE_FORMATS = ['D/M/YYYY', 'DD/M/YYYY', 'D/MM/YYYY', 'DD/MM/YYYY'];

/** One or two letters, six digits and a check digit, with or without brackets: A123456(3). */
const HKID_PATTERN = /^[A-Z]{1,2}\d{6}\(?[0-9A]\)?$/;
const HKID_BRACKETS = /[()]/g;
const HKID_DIGIT_COUNT = 6;
const HKID_LETTER_COUNT = 2;
// A one-letter HKID is checked as if it began with a space, which counts as 36.
const HKID_MISSING_LETTER = ' ';
const HKID_MISSING_LETTER_VALUE = 36;
const HKID_FIRST_LETTER_VALUE = 10;
const HKID_FIRST_WEIGHT = 9;
const HKID_CHECK_MODULUS = 11;
const HKID_CHECK_VALUE_WRITTEN_AS_A = 10;
const HKID_CHECK_A = 'A';

export type FormatCheck = {
  /** The value tidied for its format, such as a digits value without spaces. */
  value: string;
  problem?: FormatProblem;
};

/** The format in force for this form, once any choice it follows is known. */
type CheckedField = { fieldType: FieldType; format?: FixedFieldFormat };

/**
 * Tidies a value read from the form and says whether it fits the field's format. Every date
 * field must hold a real date; a blank value is not checked, as it is already sent for review.
 */
export const checkFieldFormat = (
  value: string,
  { fieldType, format }: CheckedField,
  today: Dayjs,
): FormatCheck => {
  if (value === '') {
    return { value };
  }
  if (format?.kind === 'hkid') {
    return checkHkid(value);
  }
  if (format?.kind === 'digits') {
    return checkDigits(value, format);
  }
  if (fieldType === 'date') {
    return checkDate(value, { isRecentDate: format?.kind === 'recentDate', today });
  }
  return { value };
};

const checkHkid = (value: string): FormatCheck => {
  const compact = value.replace(WHITESPACE, '').toUpperCase();
  if (!HKID_PATTERN.test(compact)) {
    return { value, problem: 'invalidHkid' };
  }
  const characters = compact.replace(HKID_BRACKETS, '');
  const checkDigit = characters.slice(-1);
  const digits = characters.slice(-1 - HKID_DIGIT_COUNT, -1);
  const letters = characters.slice(0, -1 - HKID_DIGIT_COUNT);
  if (calculateHkidCheckDigit(letters, digits) !== checkDigit) {
    return { value, problem: 'invalidHkid' };
  }
  return { value: `${letters}${digits}(${checkDigit})` };
};

const calculateHkidCheckDigit = (letters: string, digits: string): string => {
  const letterValues = [...letters.padStart(HKID_LETTER_COUNT, HKID_MISSING_LETTER)].map(
    toHkidLetterValue,
  );
  const characterValues = [...letterValues, ...[...digits].map(Number)];
  let weightedSum = 0;
  characterValues.forEach((characterValue, position) => {
    weightedSum += characterValue * (HKID_FIRST_WEIGHT - position);
  });
  const checkValue = (HKID_CHECK_MODULUS - (weightedSum % HKID_CHECK_MODULUS)) % HKID_CHECK_MODULUS;
  return checkValue === HKID_CHECK_VALUE_WRITTEN_AS_A ? HKID_CHECK_A : String(checkValue);
};

const toHkidLetterValue = (letter: string): number =>
  letter === HKID_MISSING_LETTER
    ? HKID_MISSING_LETTER_VALUE
    : letter.charCodeAt(0) - 'A'.charCodeAt(0) + HKID_FIRST_LETTER_VALUE;

const checkDigits = (
  value: string,
  { minLength, maxLength }: { minLength?: number; maxLength?: number },
): FormatCheck => {
  const digits = value.replace(WHITESPACE, '');
  if (!DIGITS_ONLY.test(digits)) {
    return { value: digits, problem: 'notDigits' };
  }
  if (minLength !== undefined && digits.length < minLength) {
    return { value: digits, problem: 'tooFewDigits' };
  }
  if (maxLength !== undefined && digits.length > maxLength) {
    return { value: digits, problem: 'tooManyDigits' };
  }
  return { value: digits };
};

const checkDate = (
  value: string,
  { isRecentDate, today }: { isRecentDate: boolean; today: Dayjs },
): FormatCheck => {
  const date = parseFormDate(value.replace(WHITESPACE, ''));
  if (date === null) {
    return { value, problem: 'invalidDate' };
  }
  if (!isRecentDate) {
    return { value };
  }
  if (date.isAfter(today, 'day')) {
    return { value, problem: 'futureDate' };
  }
  if (date.isBefore(today.subtract(RECENT_DATE_MAX_AGE_MONTHS, 'month'), 'day')) {
    return { value, problem: 'oldDate' };
  }
  return { value };
};

/** Strict parsing turns away dates that do not exist, such as 30/02/2026. */
const parseFormDate = (text: string): Dayjs | null => {
  const date = dayjs(text.replace(DATE_SEPARATORS, DATE_SEPARATOR), FORM_DATE_FORMATS, true);
  return date.isValid() ? date : null;
};
