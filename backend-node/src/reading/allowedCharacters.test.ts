import { commonFormat, dateWindowFormat, digitsFormat, patternFormat } from '../test/formats.js';
import { allowedCharactersFor } from './allowedCharacters.js';

const charactersOf = (allowed: ReadonlySet<string> | undefined): string =>
  [...(allowed ?? [])].sort().join('');

describe('allowedCharactersFor', () => {
  it('allows only digits and spaces in a digits field', () => {
    expect(charactersOf(allowedCharactersFor('text', digitsFormat({ minLength: 3 })))).toBe(
      ' 0123456789',
    );
  });

  it('allows capital letters, digits and brackets in an HKID field', () => {
    const allowed = allowedCharactersFor('text', commonFormat('hkid'));

    expect([...'N777777(7) '].filter((character) => !allowed?.has(character))).toEqual([]);
    expect(allowed?.has('n')).toBe(false);
    expect(allowed?.has('/')).toBe(false);
  });

  it.each([
    ['digitsOnly' as const],
    ['bankNo' as const],
    ['branchNo' as const],
    ['empfId' as const],
    ['accountNumber' as const],
    ['hkPhoneNumber' as const],
    ['isceeNo' as const],
  ])('allows only digits and spaces in the %s common format', (name) => {
    expect(charactersOf(allowedCharactersFor('number', commonFormat(name)))).toBe(' 0123456789');
  });

  it('allows letters in either case and name punctuation in an English name', () => {
    const allowed = allowedCharactersFor('text', commonFormat('englishName'));

    expect([..."Chan Tai-man O'Neil Jr."].filter((character) => !allowed?.has(character))).toEqual(
      [],
    );
    expect(allowed?.has('1')).toBe(false);
  });

  it('allows the digits, separators and T of an AWD ID', () => {
    expect(charactersOf(allowedCharactersFor('text', commonFormat('awdId')))).toBe(
      ' -.0123456789T',
    );
  });

  it.each([['email' as const], ['chineseName' as const]])(
    'allows any character in the %s common format',
    (name) => {
      expect(allowedCharactersFor('text', commonFormat(name))).toBeUndefined();
    },
  );

  it('allows the digits, capital letters and written characters a pattern asks for', () => {
    expect(charactersOf(allowedCharactersFor('text', patternFormat('HK-9')))).toBe(
      ' -0123456789HK',
    );
    expect(charactersOf(allowedCharactersFor('text', patternFormat('A')))).toBe(
      ' ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    );
  });

  it.each([
    ['with a date window', dateWindowFormat({ maxAgeMonths: 6, allowsFutureDates: false })],
    ['without a format', undefined],
  ])('allows digits, slashes and dashes in a date field %s', (_case, format) => {
    expect(charactersOf(allowedCharactersFor('date', format))).toBe(' -/0123456789');
  });

  it('allows digits with commas and points in a number field without a format', () => {
    expect(charactersOf(allowedCharactersFor('number', undefined))).toBe(' ,.0123456789');
  });

  it('lets a number field with a digits format hold digits only', () => {
    expect(charactersOf(allowedCharactersFor('number', digitsFormat()))).toBe(' 0123456789');
  });

  it('allows any character in a text field without a format', () => {
    expect(allowedCharactersFor('text', undefined)).toBeUndefined();
  });
});
