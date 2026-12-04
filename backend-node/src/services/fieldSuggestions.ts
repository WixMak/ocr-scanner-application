import { randomUUID } from 'node:crypto';
import {
  FIELD_KEY_MAX_LENGTH,
  type ChoiceOption,
  type FieldType,
  type TemplateField,
} from '../schemas.js';
import type { DetectedOption, DetectedSlot } from './fieldDetection.js';

const FALLBACK_KEY_PREFIX = 'field';
const ASCII_WORD_PATTERN = /[A-Za-z][A-Za-z0-9]*/g;
const LEADING_DIGITS_PATTERN = /^[0-9]+/;
const FIRST_DUPLICATE_NUMBER = 2;
const FIRST_FALLBACK_NUMBER = 1;

const DATE_KEYWORDS = ['date', 'dob', 'birth', '日期', '出生', '生日'];
const SIGNATURE_KEYWORDS = ['signature', '簽名', '签名'];
const NUMBER_KEYWORDS = [
  'phone',
  'tel',
  'mobile',
  'fax',
  'amount',
  'salary',
  'contribution',
  'age',
  'qty',
  'quantity',
  '电话',
  '電話',
  '手机',
  '手機',
  '传真',
  '傳真',
  '金额',
  '金額',
  '薪',
  '供款',
  '年龄',
  '年齡',
  '数量',
  '數量',
];

const createId = (): string => randomUUID().replaceAll('-', '');

/** Keys must be unique across the whole form, not just within one page. */
export const suggestTemplateFields = (slotsByPage: DetectedSlot[][]): TemplateField[] => {
  const usedKeys = new Set<string>();
  return slotsByPage.flatMap((slots, pageIndex) =>
    slots.map((slot) => {
      const key = suggestFieldKey(slot.label, usedKeys);
      usedKeys.add(key);
      return {
        id: createId(),
        key,
        label: slot.label,
        fieldType: suggestFieldType(slot),
        pageIndex,
        box: slot.box,
        options: slot.options.map(toChoiceOption),
      };
    }),
  );
};

const toChoiceOption = (option: DetectedOption): ChoiceOption => ({
  id: createId(),
  label: option.label,
  box: option.box,
});

/** Build a camelCase key from the label's English words, e.g. '姓名 Full Name' -> fullName. */
export const suggestFieldKey = (label: string, usedKeys: ReadonlySet<string>): string => {
  const words = (label.match(ASCII_WORD_PATTERN) ?? []).map((word) => word.toLowerCase());
  const joinedWords = toCamelCase(words).replace(LEADING_DIGITS_PATTERN, '');
  const baseKey = joinedWords.slice(0, FIELD_KEY_MAX_LENGTH);
  if (baseKey === '') {
    return firstUnusedNumberedKey(FALLBACK_KEY_PREFIX, usedKeys, FIRST_FALLBACK_NUMBER);
  }
  if (!usedKeys.has(baseKey)) {
    return baseKey;
  }
  return firstUnusedNumberedKey(baseKey, usedKeys, FIRST_DUPLICATE_NUMBER);
};

const toCamelCase = (lowercaseWords: readonly string[]): string =>
  lowercaseWords
    .map((word, wordIndex) => (wordIndex === 0 ? word : capitaliseFirstLetter(word)))
    .join('');

const capitaliseFirstLetter = (word: string): string =>
  `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

const firstUnusedNumberedKey = (
  prefix: string,
  usedKeys: ReadonlySet<string>,
  firstNumber: number,
): string => {
  let number = firstNumber;
  while (usedKeys.has(numberedKey(prefix, number))) {
    number += 1;
  }
  return numberedKey(prefix, number);
};

const numberedKey = (prefix: string, number: number): string => {
  const suffix = String(number);
  return `${prefix.slice(0, FIELD_KEY_MAX_LENGTH - suffix.length)}${suffix}`;
};

const suggestFieldType = (slot: DetectedSlot): FieldType => {
  if (slot.options.length > 0) {
    return 'choice';
  }
  if (slot.fieldType !== null) {
    return slot.fieldType;
  }
  return guessFieldType(slot.label);
};

export const guessFieldType = (label: string): FieldType => {
  const lowered = label.toLowerCase();
  if (DATE_KEYWORDS.some((keyword) => lowered.includes(keyword))) {
    return 'date';
  }
  if (SIGNATURE_KEYWORDS.some((keyword) => lowered.includes(keyword))) {
    return 'signature';
  }
  if (NUMBER_KEYWORDS.some((keyword) => lowered.includes(keyword))) {
    return 'number';
  }
  return 'text';
};
