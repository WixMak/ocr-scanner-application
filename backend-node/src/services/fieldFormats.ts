import dayjs, { type Dayjs } from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import type { FieldType, FormatProblem, FormatRule, FormFormat } from '../schemas.js';
import { matchesPatternMask } from '../utils/patternMask.js';
import { checkCommonFormat } from './commonFormats.js';

dayjs.extend(customParseFormat);

const WHITESPACE = /\s+/g;
const DIGITS_ONLY = /^\d+$/;
const DATE_SEPARATORS = /[.-]/g;
const DATE_SEPARATOR = '/';
const WRITTEN_DATE_SEPARATORS = new Set(['/', '.', '-']);
// A short upright slash is easily read as a 1, as in 29/10/2026 read as 2911012026.
const SEPARATOR_READ_AS_DIGIT = '1';
/** Day, month and year as written on Hong Kong forms, with or without leading zeros. */
const FORM_DATE_FORMATS = ['D/M/YYYY', 'DD/M/YYYY', 'D/MM/YYYY', 'DD/MM/YYYY'];

export type FormatCheck = {
  /** The value tidied for its format, such as a digits value without spaces. */
  value: string;
  problem?: FormatProblem;
};

/** The format in force for this form, once any choice it follows is known. */
type CheckedField = { fieldType: FieldType; format?: FormatRule };

type DateWindow = Extract<FormFormat, { kind: 'dateWindow' }>;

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
  if (format?.kind === 'common') {
    return checkCommonFormat(value, format.name);
  }
  if (format?.kind === 'pattern') {
    return checkPattern(value, format.pattern);
  }
  if (format?.kind === 'digits') {
    return checkDigits(value, format);
  }
  if (fieldType === 'date') {
    const dateWindow = format?.kind === 'dateWindow' ? format : undefined;
    return checkDate(value, { dateWindow, today });
  }
  return { value };
};

const checkPattern = (value: string, mask: string): FormatCheck => {
  const compact = value.replace(WHITESPACE, '');
  return matchesPatternMask(compact, mask)
    ? { value: compact }
    : { value: compact, problem: 'patternMismatch' };
};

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

/** Without a window, any real date fits. */
type DateRules = { dateWindow: DateWindow | undefined; today: Dayjs };

const checkDate = (value: string, dateRules: DateRules): FormatCheck => {
  const compact = value.replace(WHITESPACE, '');
  const date = parseFormDate(compact);
  if (date !== null) {
    return { value, problem: findDateWindowProblem(date, dateRules) };
  }
  const repairedDate = repairSeparatorsReadAsDigits(compact);
  if (repairedDate === null) {
    return { value, problem: 'invalidDate' };
  }
  // The separators were guessed, so a person must check the date even when it fits.
  return {
    value: repairedDate.text,
    problem: findDateWindowProblem(repairedDate.date, dateRules) ?? 'guessedDateSeparators',
  };
};

const findDateWindowProblem = (
  date: Dayjs,
  { dateWindow, today }: DateRules,
): FormatProblem | undefined => {
  if (dateWindow === undefined) {
    return undefined;
  }
  const { maxAgeMonths, allowsFutureDates } = dateWindow;
  if (!allowsFutureDates && date.isAfter(today, 'day')) {
    return 'futureDate';
  }
  if (maxAgeMonths !== undefined && date.isBefore(today.subtract(maxAgeMonths, 'month'), 'day')) {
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
