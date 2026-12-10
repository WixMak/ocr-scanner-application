import { upgradeLegacyFormats } from './legacyFormats.js';

const BOX = { x: 10, y: 10, width: 100, height: 40 };

const storedField = (key: string, format?: unknown) => ({
  id: `id-${key}`,
  key,
  label: key,
  fieldType: 'text',
  pageIndex: 0,
  box: BOX,
  options: [],
  format,
});

const storedTemplate = (fields: unknown[]) => ({
  id: 'ba0308fa816e436096e00c59aef03490',
  name: 'DDA',
  pages: [{ imageWidth: 1654, imageHeight: 2339 }],
  fields,
  createdAt: '2026-11-24T10:43:39Z',
  updatedAt: '2026-11-24T10:43:39Z',
});

const RECENT_DATE = {
  id: 'legacy-recent-date',
  name: 'Recent date',
  kind: 'dateWindow',
  maxAgeMonths: 6,
  allowsFutureDates: false,
};

describe('upgradeLegacyFormats', () => {
  it('makes HKID and digits of any length common, and moves the other formats into form formats', () => {
    const upgraded = upgradeLegacyFormats(
      storedTemplate([
        storedField('documentNo', { kind: 'hkid' }),
        storedField('bankNo', { kind: 'digits', minLength: 3, maxLength: 3 }),
        storedField('accountNo', { kind: 'digits' }),
        storedField('signedOn', { kind: 'recentDate' }),
        storedField('name'),
      ]),
    );

    expect(upgraded).toMatchObject({
      name: 'DDA',
      formats: [
        { id: 'legacy-digits-3-3', name: 'Digits 3-3', kind: 'digits', minLength: 3, maxLength: 3 },
        RECENT_DATE,
      ],
      fields: [
        { key: 'documentNo', format: { kind: 'common', name: 'hkid' } },
        { key: 'bankNo', format: { kind: 'form', formFormatId: 'legacy-digits-3-3' } },
        { key: 'accountNo', format: { kind: 'common', name: 'digitsOnly' } },
        { key: 'signedOn', format: { kind: 'form', formFormatId: 'legacy-recent-date' } },
        { key: 'name', format: undefined },
      ],
    });
  });

  it('shares one form format between fields with the same rule', () => {
    const upgraded = upgradeLegacyFormats(
      storedTemplate([
        storedField('bankNo', { kind: 'digits', minLength: 3, maxLength: 3 }),
        storedField('branchNo', { kind: 'digits', minLength: 3, maxLength: 3 }),
      ]),
    );

    expect(upgraded).toMatchObject({ formats: [{ id: 'legacy-digits-3-3' }] });
  });

  it('names a form format for digits with only one length by the limit it has', () => {
    const upgraded = upgradeLegacyFormats(
      storedTemplate([
        storedField('accountNo', { kind: 'digits', minLength: 6 }),
        storedField('payrollGroupId', { kind: 'digits', maxLength: 10 }),
      ]),
    );

    expect(upgraded).toMatchObject({
      formats: [
        { id: 'legacy-digits-6-any', name: 'Digits 6-any', minLength: 6 },
        { id: 'legacy-digits-any-10', name: 'Digits any-10', maxLength: 10 },
      ],
    });
  });

  it('upgrades the format of each option of a choice the field follows', () => {
    const upgraded = upgradeLegacyFormats(
      storedTemplate([
        storedField('documentNo', {
          kind: 'followsChoice',
          choiceFieldId: 'document-type',
          formatsByOption: {
            'hkid-card': { kind: 'hkid' },
            'bank-card': { kind: 'digits', minLength: 8, maxLength: 8 },
            other: { kind: 'digits' },
          },
        }),
      ]),
    );

    expect(upgraded).toMatchObject({
      formats: [{ id: 'legacy-digits-8-8' }],
      fields: [
        {
          format: {
            kind: 'followsChoice',
            choiceFieldId: 'document-type',
            formatsByOption: {
              'hkid-card': { kind: 'common', name: 'hkid' },
              'bank-card': { kind: 'form', formFormatId: 'legacy-digits-8-8' },
              other: { kind: 'common', name: 'digitsOnly' },
            },
          },
        },
      ],
    });
  });

  it('leaves a template saved in the new shape as it is', () => {
    const saved = {
      ...storedTemplate([storedField('name')]),
      formats: [RECENT_DATE],
    };

    expect(upgradeLegacyFormats(saved)).toBe(saved);
  });

  it('leaves content that is not a template as it is, for the template schema to reject', () => {
    expect(upgradeLegacyFormats({ name: 'No fields' })).toEqual({ name: 'No fields' });
  });
});
