import { nameField, phoneField } from '../../test/fixtures';
import { isTemplateValid, suggestUnusedKey, validateTemplate } from './templateValidation';

describe('validateTemplate', () => {
  it('accepts a named template with unique valid keys', () => {
    const validation = validateTemplate('MPF', [nameField, phoneField]);

    expect(isTemplateValid(validation)).toBe(true);
  });

  it('reports a blank name', () => {
    const validation = validateTemplate('   ', [nameField]);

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

    const validation = validateTemplate('MPF', fields);

    expect(Object.fromEntries(validation.keyProblems)).toEqual({
      a: 'required',
      b: 'invalid',
      c: 'duplicate',
      d: 'duplicate',
    });
  });

  it.each([
    [{ kind: 'digits', minLength: 8, maxLength: 8 }, true],
    [{ kind: 'digits', minLength: 8 }, true],
    [{ kind: 'digits', maxLength: 3 }, true],
    [{ kind: 'digits', minLength: 9, maxLength: 8 }, false],
    [{ kind: 'hkid' }, true],
  ] as const)('checks the digit lengths of the format %j', (format, isValid) => {
    const validation = validateTemplate('MPF', [nameField, { ...phoneField, format }]);

    expect(validation.digitLengthProblemFieldIds.has(phoneField.id)).toBe(!isValid);
    expect(isTemplateValid(validation)).toBe(isValid);
  });

  it('checks the digit lengths of each format a field may take from the choice it follows', () => {
    const format = {
      kind: 'followsChoice',
      choiceFieldId: 'field-account-type',
      formatsByOption: {
        'option-personal': { kind: 'hkid' },
        'option-joint': { kind: 'digits', minLength: 9, maxLength: 8 },
      },
    } as const;

    const validation = validateTemplate('MPF', [{ ...nameField, format }]);

    expect([...validation.digitLengthProblemFieldIds]).toEqual([nameField.id]);
  });

  it('accepts camelCase and snake_case keys', () => {
    const fields = [
      { ...nameField, key: 'fullName' },
      { ...phoneField, key: 'phone_number' },
    ];

    expect(isTemplateValid(validateTemplate('MPF', fields))).toBe(true);
  });
});

describe('suggestUnusedKey', () => {
  it('numbers new fields after the existing ones and skips taken keys', () => {
    expect(suggestUnusedKey([])).toBe('field1');
    expect(suggestUnusedKey([nameField, { ...phoneField, key: 'field3' }])).toBe('field4');
  });
});
