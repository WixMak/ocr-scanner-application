import { randomUUID } from 'node:crypto';
import {
  COMMON_FORMATS_BY_FIELD_TYPE,
  FIELD_KEY_MAX_LENGTH,
  type ChoiceOption,
  type CommonFormat,
  type CommonFormatName,
  type FieldType,
  type TemplateField,
} from '../shared/schemas.js';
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

/**
 * Label words that suggest a common format, checked in order: a document number that may be an
 * HKID or a passport gets the format that accepts both, and "surname in English" is a name.
 */
const COMMON_FORMAT_KEYWORDS: readonly { name: CommonFormatName; keywords: readonly string[] }[] = [
  { name: 'email', keywords: ['email', 'e-mail', '電郵', '电邮'] },
  { name: 'idNumber', keywords: ['passport', '護照', '护照'] },
  { name: 'hkid', keywords: ['hkid', '香港身份證', '香港身份证'] },
  { name: 'empfId', keywords: ['empf'] },
  { name: 'hkPhoneNumber', keywords: ['mobile', 'phone', '手機', '手机', '電話', '电话'] },
  // Not "bank no." or "branch no.": an account number label can say "(Exclude Bank No. and Branch No.)".
  { name: 'bankNo', keywords: ['bank code', '銀行編號', '銀行號碼', '银行编号', '银行号码'] },
  { name: 'branchNo', keywords: ['branch code', '分行編號', '分行號碼', '分行编号', '分行号码'] },
  { name: 'englishName', keywords: ['name in english', 'english name', '英文姓名'] },
  { name: 'chineseName', keywords: ['name in chinese', 'chinese name', '中文姓名'] },
];

const createId = (): string => randomUUID().replaceAll('-', '');

/** Keys must be unique across the whole form, not just within one page. */
export const suggestTemplateFields = (slotsByPage: DetectedSlot[][]): TemplateField[] => {
  const usedKeys = new Set<string>();
  return slotsByPage.flatMap((slots, pageIndex) =>
    slots.map((slot) => {
      const key = suggestFieldKey(slot.label, usedKeys);
      usedKeys.add(key);
      const fieldType = suggestFieldType(slot);
      return {
        id: createId(),
        key,
        label: slot.label,
        fieldType,
        pageIndex,
        box: slot.box,
        options: slot.options.map(toChoiceOption),
        format: suggestCommonFormat(slot.label, fieldType),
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

/** The first common format the label's words suggest, if it suits the field's type. */
export const suggestCommonFormat = (
  label: string,
  fieldType: FieldType,
): CommonFormat | undefined => {
  const lowered = label.toLowerCase();
  const suggested = COMMON_FORMAT_KEYWORDS.find(({ keywords }) =>
    keywords.some((keyword) => lowered.includes(keyword)),
  );
  if (suggested === undefined || !COMMON_FORMATS_BY_FIELD_TYPE[fieldType].includes(suggested.name)) {
    return undefined;
  }
  return { kind: 'common', name: suggested.name };
};
