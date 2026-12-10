/**
 * A pattern mask describes a value one character at a time: 9 is any digit, A is any letter and
 * every other character must be written as it is, such as AA999999 or 999-999.
 */
export const PATTERN_DIGIT = '9';
export const PATTERN_LETTER = 'A';

const DIGIT_EXPRESSION = String.raw`\d`;
const LETTER_EXPRESSION = '[A-Z]';
const REGEXP_SPECIAL_CHARACTERS = /[.*+?^${}()|[\]\\/-]/g;
const ESCAPED_MATCH = String.raw`\$&`;
// Letters are compared without case, as a reader may give either for a printed capital.
const IGNORE_CASE = 'i';

const toExpression = (maskCharacter: string): string => {
  if (maskCharacter === PATTERN_DIGIT) {
    return DIGIT_EXPRESSION;
  }
  if (maskCharacter === PATTERN_LETTER) {
    return LETTER_EXPRESSION;
  }
  return maskCharacter.replace(REGEXP_SPECIAL_CHARACTERS, ESCAPED_MATCH);
};

/** Whether the whole value matches the mask, letters in either case. */
export const matchesPatternMask = (value: string, mask: string): boolean =>
  new RegExp(`^${[...mask].map(toExpression).join('')}$`, IGNORE_CASE).test(value);
