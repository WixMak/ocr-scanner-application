import type { FieldType, FixedFieldFormat } from '../schemas.js';

/** The only characters a reader may give for a field. */
export type AllowedCharacters = ReadonlySet<string>;

const DIGITS = '0123456789';
const UPPERCASE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// A gap between groups, such as in '9123 4567', must stay a gap rather than become a character.
const SPACE = ' ';
const HKID_BRACKETS = '()';
// Dates are written DD/MM/YYYY or DD-MM-YYYY.
const DATE_SEPARATORS = '/-';
const AMOUNT_SEPARATORS = ',.';

const toCharacterSet = (...groups: string[]): AllowedCharacters => new Set(groups.join(''));

const DIGITS_ONLY = toCharacterSet(DIGITS, SPACE);
const HKID_CHARACTERS = toCharacterSet(UPPERCASE_LETTERS, DIGITS, HKID_BRACKETS, SPACE);
const DATE_CHARACTERS = toCharacterSet(DIGITS, DATE_SEPARATORS, SPACE);
const AMOUNT_CHARACTERS = toCharacterSet(DIGITS, AMOUNT_SEPARATORS, SPACE);

const ALLOWED_CHARACTERS_BY_FORMAT: Readonly<Record<FixedFieldFormat['kind'], AllowedCharacters>> = {
  digits: DIGITS_ONLY,
  hkid: HKID_CHARACTERS,
  recentDate: DATE_CHARACTERS,
};

/**
 * The characters a field of this type and format can hold, or undefined when it can hold any,
 * such as a name or an address.
 */
export const allowedCharactersFor = (
  fieldType: FieldType,
  format: FixedFieldFormat | undefined,
): AllowedCharacters | undefined => {
  if (format !== undefined) {
    return ALLOWED_CHARACTERS_BY_FORMAT[format.kind];
  }
  if (fieldType === 'date') {
    return DATE_CHARACTERS;
  }
  if (fieldType === 'number') {
    return AMOUNT_CHARACTERS;
  }
  return undefined;
};
