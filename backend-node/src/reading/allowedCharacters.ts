import type { CommonFormatName, FieldType, FormatRule, FormFormatKind } from '../shared/schemas.js';
import { PATTERN_DIGIT, PATTERN_LETTER } from '../formats/patternMask.js';

/** The only characters a reader may give for a field. */
export type AllowedCharacters = ReadonlySet<string>;

const DIGITS = '0123456789';
const UPPERCASE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWERCASE_LETTERS = 'abcdefghijklmnopqrstuvwxyz';
// A gap between groups, such as in '9123 4567', must stay a gap rather than become a character.
const SPACE = ' ';
const HKID_BRACKETS = '()';
// Dates are written DD/MM/YYYY or DD-MM-YYYY.
const DATE_SEPARATORS = '/-';
const AMOUNT_SEPARATORS = ',.';
const ENGLISH_NAME_PUNCTUATION = ".-'`";
const AWD_ID_SEPARATORS = '-.T';

const toCharacterSet = (...groups: string[]): AllowedCharacters => new Set(groups.join(''));

const DIGITS_ONLY = toCharacterSet(DIGITS, SPACE);
const HKID_CHARACTERS = toCharacterSet(UPPERCASE_LETTERS, DIGITS, HKID_BRACKETS, SPACE);
const CODE_CHARACTERS = toCharacterSet(UPPERCASE_LETTERS, DIGITS, SPACE);
const DATE_CHARACTERS = toCharacterSet(DIGITS, DATE_SEPARATORS, SPACE);
const AMOUNT_CHARACTERS = toCharacterSet(DIGITS, AMOUNT_SEPARATORS, SPACE);

/** Left out for formats such as names in Chinese or email addresses, which can hold almost any. */
const ALLOWED_CHARACTERS_BY_COMMON_FORMAT: Readonly<
  Partial<Record<CommonFormatName, AllowedCharacters>>
> = {
  digitsOnly: DIGITS_ONLY,
  bankNo: DIGITS_ONLY,
  branchNo: DIGITS_ONLY,
  hkid: HKID_CHARACTERS,
  idNumber: CODE_CHARACTERS,
  empfId: DIGITS_ONLY,
  empfIdEmployer: DIGITS_ONLY,
  empfIdMember: DIGITS_ONLY,
  accountNumber: DIGITS_ONLY,
  hkPhoneNumber: DIGITS_ONLY,
  cnPhoneNumber: DIGITS_ONLY,
  phoneNumber: DIGITS_ONLY,
  referenceNumber: CODE_CHARACTERS,
  englishName: toCharacterSet(UPPERCASE_LETTERS, LOWERCASE_LETTERS, ENGLISH_NAME_PUNCTUATION, SPACE),
  awdId: toCharacterSet(DIGITS, AWD_ID_SEPARATORS, SPACE),
  isceeNo: DIGITS_ONLY,
};

const ALLOWED_CHARACTERS_BY_FORM_FORMAT: Readonly<
  Record<Exclude<FormFormatKind, 'pattern'>, AllowedCharacters>
> = {
  digits: DIGITS_ONLY,
  dateWindow: DATE_CHARACTERS,
};

const toMaskCharacters = (maskCharacter: string): string => {
  if (maskCharacter === PATTERN_DIGIT) {
    return DIGITS;
  }
  return maskCharacter === PATTERN_LETTER ? UPPERCASE_LETTERS : maskCharacter;
};

/** The digits, capital letters and written characters a pattern mask asks for. */
const allowedCharactersForPattern = (mask: string): AllowedCharacters =>
  toCharacterSet(...[...mask].map(toMaskCharacters), SPACE);

const allowedCharactersForFormat = (format: FormatRule): AllowedCharacters | undefined => {
  if (format.kind === 'common') {
    return ALLOWED_CHARACTERS_BY_COMMON_FORMAT[format.name];
  }
  if (format.kind === 'pattern') {
    return allowedCharactersForPattern(format.pattern);
  }
  return ALLOWED_CHARACTERS_BY_FORM_FORMAT[format.kind];
};

/**
 * The characters a field of this type and format can hold, or undefined when it can hold any,
 * such as a name or an address.
 */
export const allowedCharactersFor = (
  fieldType: FieldType,
  format: FormatRule | undefined,
): AllowedCharacters | undefined => {
  if (format !== undefined) {
    return allowedCharactersForFormat(format);
  }
  if (fieldType === 'date') {
    return DATE_CHARACTERS;
  }
  if (fieldType === 'number') {
    return AMOUNT_CHARACTERS;
  }
  return undefined;
};
