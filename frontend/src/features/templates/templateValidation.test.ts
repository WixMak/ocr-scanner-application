import type { FormFormat } from '../../api/schemas';
import { memberAccountFormat, nameField, phoneField } from '../../test/fixtures';
import { isTemplateValid, suggestUnusedKey, validateTemplate } from './templateValidation';

describe('validateTemplate', () => {
  it('accepts a named template with unique valid keys', () => {
    const validation = validateTemplate('MPF', [nameField, phoneField], [memberAccountFormat]);

    expect(isTemplateValid(validation)).toBe(true);
  });

  it('reports a blank name', () => {
    const validation = validateTemplate('   ', [nameField], []);

    expect(validation.isNameMissing).toBe(true);
    expect(isTemplateValid(validation)).toBe(false);
  });

  it('reports missing, invalid and duplicate keys per field', () => {
    const fields = [
      { ...nameField, id: 'a', key: '' },
      { ...nameField, id: 'b', key: 'FullName' },
      { ...nameField, id: 'c', key: 'phone' },
      { ...phoneField, id: 'd', key: 'phone' },
    ];

    const validation = validateTemplate('MPF', fields, []);

    expect(Object.fromEntries(validation.keyProblems)).toEqual({
      a: 'required',
      b: 'invalid',
      c: 'duplicate',
      d: 'duplicate',
    });
  });

  it.each<[string, FormFormat, string[]]>([
    ['a blank name', { ...memberAccountFormat, name: '  ' }, ['nameRequired']],
    [
      'digit lengths the wrong way round',
      { ...memberAccountFormat, minLength: 9 },
      ['digitLengths'],
    ],
    ['an empty pattern', { id: 'code', name: 'Code', kind: 'pattern', pattern: '' }, ['patternRequired']],
    [
      'a pattern with a space, and no name',
      { id: 'code', name: '', kind: 'pattern', pattern: 'AA 99' },
      ['nameRequired', 'patternHasSpaces'],
    ],
  ])('reports a form format with %s', (_case, formFormat, problems) => {
    const validation = validateTemplate('MPF', [nameField], [formFormat]);

    expect(validation.formFormatProblems.get(formFormat.id)).toEqual(problems);
    expect(isTemplateValid(validation)).toBe(false);
  });

  it.each<[string, FormFormat]>([
    ['digits with only a minimum', { id: 'digits', name: 'Digits', kind: 'digits', minLength: 8 }],
    ['a pattern', { id: 'code', name: 'Code', kind: 'pattern', pattern: 'AA999-9' }],
    [
      'a date window',
      { id: 'date', name: 'Recent', kind: 'dateWindow', maxAgeMonths: 6, allowsFutureDates: false },
    ],
  ])('accepts a form format with %s', (_case, formFormat) => {
    const validation = validateTemplate('MPF', [nameField], [formFormat]);

    expect(validation.formFormatProblems.size).toBe(0);
  });

  it('accepts camelCase and snake_case keys', () => {
    const fields = [
      { ...nameField, key: 'fullName' },
      { ...phoneField, key: 'phone_number' },
    ];

    expect(isTemplateValid(validateTemplate('MPF', fields, []))).toBe(true);
  });
});

describe('suggestUnusedKey', () => {
  it('numbers new fields after the existing ones and skips taken keys', () => {
    expect(suggestUnusedKey([])).toBe('field1');
    expect(suggestUnusedKey([nameField, { ...phoneField, key: 'field3' }])).toBe('field4');
  });
});
