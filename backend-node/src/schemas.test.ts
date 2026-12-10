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
    ['text', { kind: 'common', name: 'hkid' }],
    ['text', { kind: 'common', name: 'englishName' }],
    ['number', { kind: 'common', name: 'hkPhoneNumber' }],
    ['date', { kind: 'form', formFormatId: 'recent-date' }],
  ])('accepts a %s field with the format %j', (fieldType, format) => {
    expect(templateFieldSchema.parse({ ...textField, fieldType, format }).format).toEqual(format);
  });

  it('keeps a field without a format valid, as templates saved before formats have none', () => {
    expect(templateFieldSchema.parse(textField).format).toBeUndefined();
  });

  it.each([
    ['date', 'hkid', 'A date field cannot have the hkid format'],
    ['number', 'englishName', 'A number field cannot have the englishName format'],
  ])('rejects a %s field with the %s common format', (fieldType, name, message) => {
    const format = { kind: 'common', name };

    const result = templateFieldSchema.safeParse({ ...textField, fieldType, format });

    expect(issueMessages(result)).toEqual([message]);
  });

  it('rejects a common format that does not exist', () => {
    const format = { kind: 'common', name: 'postcode' };

    expect(templateFieldSchema.safeParse({ ...textField, format }).success).toBe(false);
  });

  it('checks each common format a field may take from the choice it follows', () => {
    const format = {
      kind: 'followsChoice',
      choiceFieldId: 'document-type',
      formatsByOption: {
        'hkid-card': { kind: 'common', name: 'hkid' },
        'business-registration': { kind: 'common', name: 'chineseName' },
      },
    };

    const result = templateFieldSchema.safeParse({ ...textField, fieldType: 'number', format });

    expect(issueMessages(result)).toEqual([
      'A number field cannot have the hkid format',
      'A number field cannot have the chineseName format',
    ]);
  });

  it('rejects a format that follows a choice on a field without a value to check', () => {
    const format = { kind: 'followsChoice', choiceFieldId: 'document-type', formatsByOption: {} };

    const result = templateFieldSchema.safeParse({ ...textField, fieldType: 'signature', format });

    expect(issueMessages(result)).toEqual([
      'A signature field cannot have a format that follows a choice',
    ]);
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
      formatsByOption: { 'hkid-card': { kind: 'common', name: 'hkid' } },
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

  describe('form formats', () => {
    const accountNo = { id: 'account-no', name: 'Account number', kind: 'digits', maxLength: 12 };
    const recentDate = {
      id: 'recent-date',
      name: 'Recent date',
      kind: 'dateWindow',
      maxAgeMonths: 6,
      allowsFutureDates: false,
    };
    const usingFormat = (formFormatId: string) => ({ kind: 'form', formFormatId });

    it('accepts fields using the template’s own formats, alone or through a choice', () => {
      const documentType = {
        ...textField,
        id: 'document-type',
        key: 'documentType',
        fieldType: 'choice',
        options: [{ id: 'account', label: 'Account', box: textField.box }],
      };
      const documentNo = {
        ...textField,
        key: 'documentNo',
        format: {
          kind: 'followsChoice',
          choiceFieldId: documentType.id,
          formatsByOption: { account: usingFormat(accountNo.id) },
        },
      };
      const signedOn = { ...textField, key: 'signedOn', fieldType: 'date', format: usingFormat(recentDate.id) };

      const result = templateUpdateSchema.safeParse({
        name: 'DDA',
        formats: [accountNo, recentDate],
        fields: [documentType, documentNo, signedOn],
      });

      expect(result.success).toBe(true);
    });

    it('accepts a template sent without formats, as one from before they existed', () => {
      expect(templateUpdateSchema.safeParse({ name: 'DDA', fields: [textField] }).success).toBe(true);
    });

    it('rejects a field using a format the template does not have', () => {
      const result = templateUpdateSchema.safeParse({
        name: 'DDA',
        formats: [],
        fields: [{ ...textField, format: usingFormat(accountNo.id) }],
      });

      expect(issueMessages(result)).toEqual([
        "full_name uses a format that is not one of this template's formats",
      ]);
    });

    it('rejects a form format whose kind does not suit the field type', () => {
      const result = templateUpdateSchema.safeParse({
        name: 'DDA',
        formats: [recentDate],
        fields: [{ ...textField, format: usingFormat(recentDate.id) }],
      });

      expect(issueMessages(result)).toEqual(['A text field cannot have the dateWindow format']);
    });

    it.each([
      ['two formats with one id', [accountNo, accountNo], 'Format ids must be unique'],
      [
        'a minimum length above the maximum',
        [{ ...accountNo, minLength: 13 }],
        'The minimum length is above the maximum',
      ],
    ])('rejects %s', (_case, formats, message) => {
      const result = templateUpdateSchema.safeParse({ name: 'DDA', formats, fields: [] });

      expect(issueMessages(result)).toEqual([message]);
    });

    it.each([
      ['a blank name', { ...accountNo, name: '  ' }],
      ['a pattern with a space', { id: 'code', name: 'Code', kind: 'pattern', pattern: 'AA 99' }],
      ['an empty pattern', { id: 'code', name: 'Code', kind: 'pattern', pattern: '' }],
      ['a date window without a future-dates setting', { ...recentDate, allowsFutureDates: undefined }],
    ])('rejects a form format with %s', (_case, format) => {
      const result = templateUpdateSchema.safeParse({ name: 'DDA', formats: [format], fields: [] });

      expect(result.success).toBe(false);
    });
  });
});

describe('templateSchema', () => {
  it('reads timestamps saved with microseconds', () => {
    const saved = {
      id: 'eba0c85ebab740b1aa24de14207468a6',
      name: 'Saved',
      pages: [{ imageWidth: 1654, imageHeight: 2339 }],
      formats: [],
      fields: [],
      createdAt: '2026-11-24T10:43:39.319123Z',
      updatedAt: '2026-11-24T10:43:39.319123Z',
    };

    expect(templateSchema.parse(saved)).toEqual(saved);
  });

  it('gives a template saved before form formats none', () => {
    const saved = {
      id: 'eba0c85ebab740b1aa24de14207468a6',
      name: 'Saved',
      pages: [{ imageWidth: 1654, imageHeight: 2339 }],
      fields: [],
      createdAt: '2026-11-24T10:43:39Z',
      updatedAt: '2026-11-24T10:43:39Z',
    };

    expect(templateSchema.parse(saved).formats).toEqual([]);
  });
});
