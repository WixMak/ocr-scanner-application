import { templateFieldSchema, templateSchema, templateUpdateSchema } from './schemas.js';

const textField = {
  id: 'id-full-name',
  key: 'full_name',
  label: '姓名 Full Name',
  fieldType: 'text',
  pageIndex: 0,
  box: { x: 10, y: 10, width: 100, height: 40 },
};

const issueMessages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? [];

describe('templateFieldSchema', () => {
  it('defaults a field without options to none', () => {
    expect(templateFieldSchema.parse(textField).options).toEqual([]);
  });

  it('needs at least one option on a choice field', () => {
    const result = templateFieldSchema.safeParse({ ...textField, fieldType: 'choice' });

    expect(issueMessages(result)).toEqual(['A choice field needs at least one option']);
  });

  it('allows options only on choice fields', () => {
    const option = { id: 'joint', label: 'Joint', box: { x: 1, y: 1, width: 5, height: 5 } };

    const result = templateFieldSchema.safeParse({ ...textField, options: [option] });

    expect(issueMessages(result)).toEqual(['Only choice fields can have options']);
  });

  it.each([
    ['text', { kind: 'hkid' }],
    ['text', { kind: 'digits' }],
    ['number', { kind: 'digits', minLength: 3, maxLength: 3 }],
    ['date', { kind: 'recentDate' }],
  ])('accepts a %s field with the format %j', (fieldType, format) => {
    expect(templateFieldSchema.parse({ ...textField, fieldType, format }).format).toEqual(format);
  });

  it('keeps a field without a format valid, as templates saved before formats have none', () => {
    expect(templateFieldSchema.parse(textField).format).toBeUndefined();
  });

  it.each([
    ['date', { kind: 'hkid' }, 'A date field cannot have the hkid format'],
    ['number', { kind: 'recentDate' }, 'A number field cannot have the recentDate format'],
  ])('rejects a %s field with the format %j', (fieldType, format, message) => {
    const result = templateFieldSchema.safeParse({ ...textField, fieldType, format });

    expect(issueMessages(result)).toEqual([message]);
  });

  it('checks each format a field may take from the choice it follows', () => {
    const format = {
      kind: 'followsChoice',
      choiceFieldId: 'document-type',
      formatsByOption: {
        'hkid-card': { kind: 'recentDate' },
        'business-registration': { kind: 'digits', minLength: 9, maxLength: 8 },
      },
    };

    const result = templateFieldSchema.safeParse({ ...textField, format });

    expect(issueMessages(result)).toEqual([
      'A text field cannot have the recentDate format',
      'The minimum length is above the maximum',
    ]);
  });

  it('rejects a format that follows a choice on a field without a value to check', () => {
    const format = { kind: 'followsChoice', choiceFieldId: 'document-type', formatsByOption: {} };

    const result = templateFieldSchema.safeParse({ ...textField, fieldType: 'signature', format });

    expect(issueMessages(result)).toEqual([
      'A signature field cannot have a format that follows a choice',
    ]);
  });

  it('rejects a digits format whose minimum length is above its maximum', () => {
    const format = { kind: 'digits', minLength: 8, maxLength: 3 };

    const result = templateFieldSchema.safeParse({ ...textField, format });

    expect(issueMessages(result)).toEqual(['The minimum length is above the maximum']);
  });

  it.each(['full_name', 'fullName'])('accepts the key %s', (key) => {
    expect(templateFieldSchema.safeParse({ ...textField, key }).success).toBe(true);
  });

  it.each([
    ['a key with a space', { key: 'full Name' }],
    ['a key that starts with a capital', { key: 'FullName' }],
    ['a box with no width', { box: { x: 0, y: 0, width: 0, height: 5 } }],
    ['a negative page', { pageIndex: -1 }],
  ])('rejects %s', (_description, change) => {
    expect(templateFieldSchema.safeParse({ ...textField, ...change }).success).toBe(false);
  });
});

describe('templateUpdateSchema', () => {
  it('rejects duplicate field keys', () => {
    const fields = [textField, textField];

    const result = templateUpdateSchema.safeParse({ name: 'Dupes', fields });

    expect(issueMessages(result)).toEqual(['Field keys must be unique']);
  });

  describe('a format that follows a choice', () => {
    const documentType = {
      ...textField,
      id: 'document-type',
      key: 'documentType',
      fieldType: 'choice',
      options: [{ id: 'hkid-card', label: 'HKID Card', box: textField.box }],
    };
    const followingFormat = (choiceFieldId: string) => ({
      kind: 'followsChoice',
      choiceFieldId,
      formatsByOption: { 'hkid-card': { kind: 'hkid' } },
    });

    it('accepts a field following a choice field of the template', () => {
      const documentNo = { ...textField, format: followingFormat(documentType.id) };

      const result = templateUpdateSchema.safeParse({ name: 'DDA', fields: [documentType, documentNo] });

      expect(result.success).toBe(true);
    });

    it.each([
      ['a field missing from the template', 'missing'],
      ['a field that is not a choice', textField.id],
    ])('rejects a field following %s', (_case, choiceFieldId) => {
      const documentNo = { ...textField, key: 'documentNo', format: followingFormat(choiceFieldId) };

      const result = templateUpdateSchema.safeParse({
        name: 'DDA',
        fields: [textField, documentType, documentNo],
      });

      expect(issueMessages(result)).toEqual([
        'A format can only follow a choice field of this template',
      ]);
    });
  });
});

describe('templateSchema', () => {
  it('reads timestamps saved with microseconds', () => {
    const saved = {
      id: 'eba0c85ebab740b1aa24de14207468a6',
      name: 'Saved',
      pages: [{ imageWidth: 1654, imageHeight: 2339 }],
      fields: [],
      createdAt: '2026-11-24T10:43:39.319123Z',
      updatedAt: '2026-11-24T10:43:39.319123Z',
    };

    expect(templateSchema.parse(saved)).toEqual(saved);
  });
});
