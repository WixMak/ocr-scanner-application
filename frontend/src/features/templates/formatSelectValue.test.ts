import { parseFixedFormatSelectValue, toFixedFormatSelectValue } from './formatSelectValue';

describe('format select values', () => {
  it.each([
    [{ kind: 'common', name: 'hkPhoneNumber' }],
    [{ kind: 'form', formFormatId: 'format-member-account' }],
  ] as const)('reads back the format %j it was made from', (format) => {
    expect(parseFixedFormatSelectValue(toFixedFormatSelectValue(format))).toEqual(format);
  });

  it.each(['none', 'common:postcode', 'follows:field-account-type'])(
    'reads %s as no common or form format',
    (selectValue) => {
      expect(parseFixedFormatSelectValue(selectValue)).toBeUndefined();
    },
  );
});
