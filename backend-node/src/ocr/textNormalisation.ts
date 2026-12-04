const FILL_CHARACTERS = '_.…-—＿．';

const isOneOf = (characters: ReadonlySet<string>, character: string | undefined): boolean =>
  character !== undefined && characters.has(character);

/** Remove any of `characters` from both ends of the text. */
export const stripCharacters = (text: string, characters: string): string => {
  const strippable = new Set(characters);
  const codePoints = Array.from(text);
  let start = 0;
  let end = codePoints.length;
  while (start < end && isOneOf(strippable, codePoints[start])) {
    start += 1;
  }
  while (end > start && isOneOf(strippable, codePoints[end - 1])) {
    end -= 1;
  }
  return codePoints.slice(start, end).join('');
};

/** Remove any of `characters` from the end of the text. */
export const stripTrailingCharacters = (text: string, characters: string): string => {
  const strippable = new Set(characters);
  const codePoints = Array.from(text);
  let end = codePoints.length;
  while (end > 0 && isOneOf(strippable, codePoints[end - 1])) {
    end -= 1;
  }
  return codePoints.slice(0, end).join('');
};

/** Remove the underscores and dot leaders a blank form uses as answer lines. */
export const stripFillCharacters = (text: string): string =>
  stripCharacters(text.trim(), FILL_CHARACTERS).trim();

// Bilingual labels print English and Chinese side by side, with notes in brackets and footnote
// marks; the reader may repeat any one of those parts before the answer.
const CHINESE_RUN_PATTERN = /\p{Script=Han}+/gu;
const LABEL_NOTE_MARK_PATTERN = /[()（）[\]【】:：#*¹²³⁴⁵⁶⁷⁸⁹⁰]+/u;
const LEADING_SEPARATORS_PATTERN = /^[\s:：\-–—,，.。]+/u;
const LATIN_WORD_CHARACTER_PATTERN = /[\p{Script=Latin}\p{N}]/u;
const REGEX_SPECIAL_CHARACTER_PATTERN = /[.*+?^${}()|[\]\\]/g;
const WHITESPACE_PATTERN = /\s+/;
const ANY_SPACING_SOURCE = String.raw`\s*`;
const MIN_LABEL_PART_LENGTH = 2;

const splitLabelParts = (label: string): string[] => {
  const chineseParts = label.match(CHINESE_RUN_PATTERN) ?? [];
  const otherParts = label
    .split(CHINESE_RUN_PATTERN)
    .flatMap((piece) => piece.split(LABEL_NOTE_MARK_PATTERN));
  return [...chineseParts, ...otherParts]
    .map((part) => part.trim())
    .filter((part) => Array.from(part).length >= MIN_LABEL_PART_LENGTH);
};

/** Spacing differs between the printed label and the reply, so any run of it matches. */
const toLeadingLabelPattern = (labelPart: string): RegExp => {
  const words = labelPart
    .split(WHITESPACE_PATTERN)
    .map((word) => word.replace(REGEX_SPECIAL_CHARACTER_PATTERN, String.raw`\$&`));
  return new RegExp(`^${words.join(ANY_SPACING_SOURCE)}`, 'iu');
};

/** An English part must end on a word break, so "Name" is not taken off "Nameplate Ltd". */
const findLeadingLabelLength = (text: string, labelParts: readonly string[]): number => {
  for (const labelPart of labelParts) {
    const matchedText = toLeadingLabelPattern(labelPart).exec(text)?.[0];
    if (matchedText === undefined) {
      continue;
    }
    const isMidWord =
      LATIN_WORD_CHARACTER_PATTERN.test(matchedText.slice(-1)) &&
      LATIN_WORD_CHARACTER_PATTERN.test(text.charAt(matchedText.length));
    if (!isMidWord) {
      return matchedText.length;
    }
  }
  return 0;
};

/**
 * Remove a field's printed label that was read along with the answer, such as
 * "Bank Name 銀行名稱: Hang Seng Bank" for "Hang Seng Bank".
 */
export const stripLeadingLabel = (text: string, label: string): string => {
  const labelParts = [label.trim(), ...splitLabelParts(label)]
    .filter((part) => part !== '')
    .sort((first, second) => second.length - first.length);
  let remaining = text.trim();
  let labelLength = findLeadingLabelLength(remaining, labelParts);
  while (labelLength > 0) {
    remaining = remaining.slice(labelLength).replace(LEADING_SEPARATORS_PATTERN, '');
    labelLength = findLeadingLabelLength(remaining, labelParts);
  }
  return remaining;
};
