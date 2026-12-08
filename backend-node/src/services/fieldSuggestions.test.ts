import type { TextLine } from '../ocr/types.js';
import { FIELD_KEY_MAX_LENGTH } from '../schemas.js';
import { NAME_LABEL_BOX, makeBlankForm } from '../test/forms.js';
import { createDetectedSlot, detectFieldSlots, type DetectedOption } from './fieldDetection.js';
import { guessFieldType, suggestFieldKey, suggestTemplateFields } from './fieldSuggestions.js';

const nameLabelLine = (): TextLine => ({ text: 'Name:', confidence: 0.99, box: NAME_LABEL_BOX });

describe('suggestFieldKey', () => {
  it.each([
    ['姓名 Full Name', 'fullName'],
    ['Date of Birth (DD/MM/YYYY)', 'dateOfBirthDdMmYyyy'],
    ['2. Employer', 'employer'],
    ['HKID No.', 'hkidNo'],
    ['姓名', 'field1'],
  ])('suggests a camelCase key from the English words of %s', (label, expectedKey) => {
    expect(suggestFieldKey(label, new Set())).toBe(expectedKey);
  });

  it('keeps suggested keys unique', () => {
    expect(suggestFieldKey('Phone', new Set(['phone', 'phone2']))).toBe('phone3');
    expect(suggestFieldKey('地址', new Set(['field1']))).toBe('field2');
  });

  it('keeps a numbered key for a long duplicate label within the maximum length', () => {
    const longLabel = 'Passport (applicable only to applicants without an HKID card) '.repeat(2);
    const firstKey = suggestFieldKey(longLabel, new Set());

    const secondKey = suggestFieldKey(longLabel, new Set([firstKey]));

    expect(firstKey).toHaveLength(FIELD_KEY_MAX_LENGTH);
    expect(secondKey.length).toBeLessThanOrEqual(FIELD_KEY_MAX_LENGTH);
    expect(secondKey.endsWith('2')).toBe(true);
    expect(secondKey).not.toBe(firstKey);
  });
});

describe('guessFieldType', () => {
  it.each([
    ['出生日期 Date of Birth', 'date'],
    ['电话 Phone', 'number'],
    ['月薪 Monthly Salary', 'number'],
    ['地址 Address', 'text'],
    ['申請人簽名 Signature of Applicant', 'signature'],
    ['Date of Signature', 'date'],
  ])('guesses the type of %s from its label', (label, expectedType) => {
    expect(guessFieldType(label)).toBe(expectedType);
  });
});

describe('suggestTemplateFields', () => {
  it('assigns ids, keys and types', () => {
    const slots = detectFieldSlots(makeBlankForm(), [nameLabelLine()]);

    const fields = suggestTemplateFields([[...slots, ...slots]]);

    expect(fields.map((field) => field.key)).toEqual(['name', 'name2']);
    expect(fields[0]?.id).not.toBe(fields[1]?.id);
    expect(fields[0]?.fieldType).toBe('text');
  });

  it('records each field page and keeps keys unique across pages', () => {
    const slots = detectFieldSlots(makeBlankForm(), [nameLabelLine()]);

    const fields = suggestTemplateFields([slots, [], slots]);

    expect(fields.map((field) => [field.key, field.pageIndex])).toEqual([
      ['name', 0],
      ['name2', 2],
    ]);
  });

  it('keeps each option label and square of a choice', () => {
    const personal: DetectedOption = {
      label: 'Personal 個人',
      box: { x: 10, y: 10, width: 30, height: 30 },
      labelBox: null,
    };
    const joint: DetectedOption = {
      label: 'Joint 聯名',
      box: { x: 200, y: 10, width: 30, height: 30 },
      labelBox: null,
    };
    const slot = createDetectedSlot(
      'Bank Account Type 銀行帳戶類別',
      { x: 10, y: 10, width: 220, height: 30 },
      { fieldType: 'choice', options: [personal, joint] },
    );

    const [field] = suggestTemplateFields([[slot]]);

    expect(field?.key).toBe('bankAccountType');
    expect(field?.fieldType).toBe('choice');
    expect(field?.options.map((option) => [option.label, option.box])).toEqual([
      [personal.label, personal.box],
      [joint.label, joint.box],
    ]);
    expect(field?.options[0]?.id).not.toBe(field?.options[1]?.id);
  });

  it('prefers the type the detector found over the keyword guess', () => {
    const slot = createDetectedSlot(
      'Phone 電話',
      { x: 10, y: 10, width: 200, height: 40 },
      { fieldType: 'text' },
    );

    expect(suggestTemplateFields([[slot]])[0]?.fieldType).toBe('text');
  });
});
