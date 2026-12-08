import { allowedCharactersFor } from './allowedCharacters.js';

const charactersOf = (allowed: ReadonlySet<string> | undefined): string =>
  [...(allowed ?? [])].sort().join('');

describe('allowedCharactersFor', () => {
  it('allows only digits and spaces in a digits field', () => {
    expect(charactersOf(allowedCharactersFor('text', { kind: 'digits', minLength: 3 }))).toBe(
      ' 0123456789',
    );
  });

  it('allows capital letters, digits and brackets in an HKID field', () => {
    const allowed = allowedCharactersFor('text', { kind: 'hkid' });

    expect([...'N777777(7) '].filter((character) => !allowed?.has(character))).toEqual([]);
    expect(allowed?.has('n')).toBe(false);
    expect(allowed?.has('/')).toBe(false);
  });

  it.each([
    ['with a recent-date format', { kind: 'recentDate' } as const],
    ['without a format', undefined],
  ])('allows digits, slashes and dashes in a date field %s', (_case, format) => {
    expect(charactersOf(allowedCharactersFor('date', format))).toBe(' -/0123456789');
  });

  it('allows digits with commas and points in a number field without a format', () => {
    expect(charactersOf(allowedCharactersFor('number', undefined))).toBe(' ,.0123456789');
  });

  it('lets a number field with a digits format hold digits only', () => {
    expect(charactersOf(allowedCharactersFor('number', { kind: 'digits' }))).toBe(' 0123456789');
  });

  it('allows any character in a text field without a format', () => {
    expect(allowedCharactersFor('text', undefined)).toBeUndefined();
  });
});
