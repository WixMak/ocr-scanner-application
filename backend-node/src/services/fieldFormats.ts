import dayjs, { type Dayjs } from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import type { FieldType, FixedFieldFormat, FormatProblem } from '../schemas.js';

dayjs.extend(customParseFormat);

const RECENT_DATE_MAX_AGE_MONTHS = 6;
const WHITESPACE = /\s+/g;
const DIGITS_ONLY = /^\d+$/;
const DATE_SEPARATORS = /[.-]/g;
const DATE_SEPARATOR = '/';
const WRITTEN_DATE_SEPARATORS = new Set(['/', '.', '-']);
// A short upright slash is easily read as a 1, as in 29/10/2026 read as 2911012026.
const SEPARATOR_READ_AS_DIGIT = '1';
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

type DateRules = { isRecentDate: boolean; today: Dayjs };

const checkDate = (value: string, dateRules: DateRules): FormatCheck => {
  const compact = value.replace(WHITESPACE, '');
  const date = parseFormDate(compact);
  if (date !== null) {
    return { value, problem: findRecentDateProblem(date, dateRules) };
  }
  const repairedDate = repairSeparatorsReadAsDigits(compact);
  if (repairedDate === null) {
    return { value, problem: 'invalidDate' };
  }
  // The separators were guessed, so a person must check the date even when it fits.
  return {
    value: repairedDate.text,
    problem: findRecentDateProblem(repairedDate.date, dateRules) ?? 'guessedDateSeparators',
  };
};

const findRecentDateProblem = (
  date: Dayjs,
  { isRecentDate, today }: DateRules,
): FormatProblem | undefined => {
  if (!isRecentDate) {
    return undefined;
  }
  if (date.isAfter(today, 'day')) {
    return 'futureDate';
  }
  if (date.isBefore(today.subtract(RECENT_DATE_MAX_AGE_MONTHS, 'month'), 'day')) {
    return 'oldDate';
  }
  return undefined;
};

type RepairedDate = { text: string; date: Dayjs };

/**
 * Tries each way of reading two of the 1s and separators as the date's separators, and keeps the
 * result only when exactly one way gives a real date, so an ambiguous value stays as read.
 */
const repairSeparatorsReadAsDigits = (compact: string): RepairedDate | null => {
  const realDates = listSeparatorPositionChoices(compact).flatMap((separatorPositions) => {
    const text = placeDateSeparators(compact, separatorPositions);
    const date = parseFormDate(text);
    return date === null ? [] : [{ text, date }];
  });
  const [onlyRealDate, ...otherRealDates] = realDates;
  if (onlyRealDate === undefined || otherRealDates.length > 0) {
    return null;
  }
  return onlyRealDate;
};

/** Every pair of positions that could be the separators: each written separator must be one. */
const listSeparatorPositionChoices = (compact: string): number[][] => {
  const characters = [...compact];
  const writtenSeparatorPositions = findPositions(characters, (character) =>
    WRITTEN_DATE_SEPARATORS.has(character),
  );
  const possibleSeparatorPositions = findPositions(
    characters,
    (character) => WRITTEN_DATE_SEPARATORS.has(character) || character === SEPARATOR_READ_AS_DIGIT,
  );
  return listPairs(possibleSeparatorPositions).filter((pair) =>
    writtenSeparatorPositions.every((position) => pair.includes(position)),
  );
};

const findPositions = (
  characters: readonly string[],
  isWanted: (character: string) => boolean,
): number[] =>
  characters.flatMap((character, position) => (isWanted(character) ? [position] : []));

const listPairs = (positions: readonly number[]): number[][] =>
  positions.flatMap((first, index) =>
    positions.slice(index + 1).map((second) => [first, second]),
  );

const placeDateSeparators = (compact: string, separatorPositions: readonly number[]): string =>
  [...compact]
    .map((character, position) =>
      separatorPositions.includes(position) ? DATE_SEPARATOR : character,
    )
    .join('');

/** Strict parsing turns away dates that do not exist, such as 30/02/2026. */
const parseFormDate = (text: string): Dayjs | null => {
  const date = dayjs(text.replace(DATE_SEPARATORS, DATE_SEPARATOR), FORM_DATE_FORMATS, true);
  return date.isValid() ? date : null;
};
