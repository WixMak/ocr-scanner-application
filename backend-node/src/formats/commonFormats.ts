import { z } from 'zod';
import type { CommonFormatName, FormatProblem } from '../shared/schemas.js';
import type { FormatCheck } from './fieldFormats.js';

const WHITESPACE = /\s+/g;
const SINGLE_SPACE = ' ';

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

const emailSchema = z.email();

const removeWhitespace = (value: string): string => value.replace(WHITESPACE, '');

const collapseWhitespace = (value: string): string =>
  value.trim().replace(WHITESPACE, SINGLE_SPACE);

/** A common format checked by matching the whole tidied value against a pattern. */
type PatternRule = {
  pattern: RegExp;
  problem: FormatProblem;
  tidy: (value: string) => string;
};

// The same rules as the online forms, matched against the whole value: a value that fails is only
// sent for review, so a stricter check costs little.
const PATTERN_RULES: Readonly<Record<Exclude<CommonFormatName, 'hkid' | 'email'>, PatternRule>> = {
  digitsOnly: { pattern: /^\d+$/, problem: 'notDigits', tidy: removeWhitespace },
  bankNo: { pattern: /^\d{3}$/, problem: 'invalidBankNo', tidy: removeWhitespace },
  branchNo: { pattern: /^\d{3}$/, problem: 'invalidBranchNo', tidy: removeWhitespace },
  idNumber: { pattern: /^[A-Za-z0-9]+$/, problem: 'invalidIdNumber', tidy: removeWhitespace },
  empfId: { pattern: /^[28]\d{10}$/, problem: 'invalidEmpfId', tidy: removeWhitespace },
  empfIdEmployer: { pattern: /^8\d{10}$/, problem: 'invalidEmpfIdEmployer', tidy: removeWhitespace },
  empfIdMember: { pattern: /^2\d{10}$/, problem: 'invalidEmpfIdMember', tidy: removeWhitespace },
  accountNumber: { pattern: /^\d{8}$/, problem: 'invalidAccountNumber', tidy: removeWhitespace },
  hkPhoneNumber: { pattern: /^[2-9]\d{7}$/, problem: 'invalidHkPhoneNumber', tidy: removeWhitespace },
  cnPhoneNumber: { pattern: /^[019]\d{10}$/, problem: 'invalidCnPhoneNumber', tidy: removeWhitespace },
  phoneNumber: { pattern: /^\d{1,30}$/, problem: 'invalidPhoneNumber', tidy: removeWhitespace },
  referenceNumber: {
    pattern: /^[A-Z]{2}[DP]\d{16}$/,
    problem: 'invalidReferenceNumber',
    tidy: removeWhitespace,
  },
  chineseName: {
    pattern:
      /^[＂-￭¨-㈱一-鿿㐀-䶿豈-﫿\u{20000}-\u{2A6D6}\u{2A700}-\u{2B739}]+$/u,
    problem: 'invalidChineseName',
    tidy: removeWhitespace,
  },
  englishName: {
    pattern: /^[A-Za-z\s.\-'`]+$/,
    problem: 'invalidEnglishName',
    tidy: collapseWhitespace,
  },
  awdId: {
    pattern: /^\d{4}-\d{2}-\d{2}-\d{2}\.\d{2}\.\d{2}\.\d{6}T\d{2}$/,
    problem: 'invalidAwdId',
    tidy: removeWhitespace,
  },
  isceeNo: { pattern: /^\d{13}$/, problem: 'invalidIsceeNo', tidy: removeWhitespace },
};

/** Tidies a value and says whether it fits a common format, which is the same on every form. */
export const checkCommonFormat = (value: string, name: CommonFormatName): FormatCheck => {
  if (name === 'hkid') {
    return checkHkid(value);
  }
  if (name === 'email') {
    return checkEmail(value);
  }
  return checkPatternRule(value, PATTERN_RULES[name]);
};

const checkPatternRule = (value: string, { pattern, problem, tidy }: PatternRule): FormatCheck => {
  const tidied = tidy(value);
  return pattern.test(tidied) ? { value: tidied } : { value: tidied, problem };
};

const checkEmail = (value: string): FormatCheck => {
  const compact = removeWhitespace(value);
  return emailSchema.safeParse(compact).success
    ? { value: compact }
    : { value: compact, problem: 'invalidEmail' };
};

const checkHkid = (value: string): FormatCheck => {
  const compact = removeWhitespace(value).toUpperCase();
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
