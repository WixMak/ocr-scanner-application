import dayjs from 'dayjs';
import { commonFormat, dateWindowFormat, digitsFormat, patternFormat } from '../test/formats.js';
import { checkFieldFormat } from './fieldFormats.js';

const TODAY = dayjs('2026-12-02');
const hkidField = { fieldType: 'text', format: commonFormat('hkid') } as const;
const digitsField = { fieldType: 'text', format: digitsFormat() } as const;
const recentDateField = {
  fieldType: 'date',
  format: dateWindowFormat({ maxAgeMonths: 6, allowsFutureDates: false }),
} as const;
const dateField = { fieldType: 'date' } as const;

describe('checkFieldFormat', () => {
  it('leaves a blank value alone, as it is already sent for review', () => {
    expect(checkFieldFormat('', hkidField, TODAY)).toEqual({ value: '' });
  });

  it('leaves a value without a format, outside a date field, as it was read', () => {
    expect(checkFieldFormat(' 9123 4567 ', { fieldType: 'number' }, TODAY)).toEqual({
      value: ' 9123 4567 ',
    });
  });

  describe('HKID', () => {
    it.each([
      ['A123456(3)', 'A123456(3)'],
      ['a 123456 3', 'A123456(3)'],
      ['N369900(3)', 'N369900(3)'],
      ['AB987654(3)', 'AB987654(3)'],
      ['A123458(A)', 'A123458(A)'],
      ['A123452(0)', 'A123452(0)'],
    ])('accepts %s with a valid check digit, written as %s', (read, tidied) => {
      expect(checkFieldFormat(read, hkidField, TODAY)).toEqual({ value: tidied });
    });

    it.each([
      ['a misread digit', 'N3699063'],
      ['a wrong check digit', 'A123456(4)'],
      ['a value that is not an HKID', '1234567890'],
      ['too few digits', 'A12345(6)'],
    ])('flags %s, keeping the value as read', (_problem, read) => {
      expect(checkFieldFormat(read, hkidField, TODAY)).toEqual({
        value: read,
        problem: 'invalidHkid',
      });
    });
  });

  it('checks a value against the common format it has', () => {
    const phoneField = { fieldType: 'number', format: commonFormat('hkPhoneNumber') } as const;

    expect(checkFieldFormat('9123 4567', phoneField, TODAY)).toEqual({ value: '91234567' });
    expect(checkFieldFormat('1123 4567', phoneField, TODAY)).toEqual({
      value: '11234567',
      problem: 'invalidHkPhoneNumber',
    });
  });

  describe('patterns', () => {
    const codeField = { fieldType: 'text', format: patternFormat('AA999-9') } as const;

    it.each([
      ['a value that matches, spaces removed', 'AB 123-4', 'AB123-4'],
      ['letters in either case', 'ab123-4', 'ab123-4'],
    ])('accepts %s', (_case, read, tidied) => {
      expect(checkFieldFormat(read, codeField, TODAY)).toEqual({ value: tidied });
    });

    it.each([
      ['a digit where a letter goes', 'A1123-4'],
      ['a missing written character', 'AB1234'],
      ['too many characters', 'AB123-45'],
    ])('flags %s', (_case, read) => {
      expect(checkFieldFormat(read, codeField, TODAY)).toEqual({
        value: read,
        problem: 'patternMismatch',
      });
    });

    it('matches characters with a meaning in regular expressions as written', () => {
      const dottedField = { fieldType: 'text', format: patternFormat('9.9') } as const;

      expect(checkFieldFormat('1.2', dottedField, TODAY).problem).toBeUndefined();
      expect(checkFieldFormat('132', dottedField, TODAY).problem).toBe('patternMismatch');
    });
  });

  describe('digits', () => {
    it('removes spaces from digits', () => {
      expect(checkFieldFormat('9123 4567', digitsField, TODAY)).toEqual({ value: '91234567' });
    });

    it.each(['93+42603', '6 1x', '12-34'])('flags %s, which holds more than digits', (read) => {
      expect(checkFieldFormat(read, digitsField, TODAY).problem).toBe('notDigits');
    });

    it('checks the number of digits against the lengths given', () => {
      const bankNoField = {
        fieldType: 'number',
        format: digitsFormat({ minLength: 3, maxLength: 3 }),
      } as const;

      expect(checkFieldFormat('024', bankNoField, TODAY)).toEqual({ value: '024' });
      expect(checkFieldFormat('02', bankNoField, TODAY)).toEqual({
        value: '02',
        problem: 'tooFewDigits',
      });
      expect(checkFieldFormat('0244', bankNoField, TODAY)).toEqual({
        value: '0244',
        problem: 'tooManyDigits',
      });
    });
  });

  describe('dates', () => {
    it.each(['29/10/2026', '1-2-2026', '01.02.2026', '29 / 10 / 2026'])(
      'accepts %s as a real date, keeping it as read',
      (read) => {
        expect(checkFieldFormat(read, dateField, TODAY)).toEqual({ value: read });
      },
    );

    it.each(['30/02/2026', '29/13/2026', '2026-10-29', 'yesterday'])(
      'flags %s in any date field, as it is not a real day, month and year',
      (read) => {
        expect(checkFieldFormat(read, dateField, TODAY)).toEqual({
          value: read,
          problem: 'invalidDate',
        });
      },
    );

    it.each([
      ['both slashes read as 1s', '2911012026', '29/10/2026'],
      ['spaces between the parts', '29 1 10 1 2026', '29/10/2026'],
      ['one slash read and one read as a 1', '29/1012026', '29/10/2026'],
      ['a dash read and one slash read as a 1', '1-112026', '1/1/2026'],
      ['one-digit day and month', '1111112026', '11/11/2026'],
    ])(
      'repairs a date with %s and sends it for review, as the slashes were guessed',
      (_case, read, repaired) => {
        expect(checkFieldFormat(read, dateField, TODAY)).toEqual({
          value: repaired,
          problem: 'guessedDateSeparators',
        });
      },
    );

    it.each([
      ['more than one real date, 1/11/2026 or 11/1/2026', '111112026'],
      ['no real date, as 29/13/2026 has no month 13', '2911312026'],
      ['too few 1s to be the slashes', '29102026'],
    ])('flags a value with %s from reading 1s as slashes, keeping it as read', (_case, read) => {
      expect(checkFieldFormat(read, dateField, TODAY)).toEqual({
        value: read,
        problem: 'invalidDate',
      });
    });

    it.each([
      ['in the future', '0311212026', '03/12/2026', 'futureDate'],
      ['more than six months ago', '0110612026', '01/06/2026', 'oldDate'],
      ['recent', '2911012026', '29/10/2026', 'guessedDateSeparators'],
    ])(
      'checks a repaired recent date %s like any other',
      (_when, read, repaired, problem) => {
        expect(checkFieldFormat(read, recentDateField, TODAY)).toEqual({
          value: repaired,
          problem,
        });
      },
    );

    it('accepts any real date in a date field without a date window', () => {
      expect(checkFieldFormat('19/11/2020', dateField, TODAY)).toEqual({ value: '19/11/2020' });
    });

    it.each([
      ['today', '02/12/2026'],
      ['exactly six months ago', '02/06/2026'],
    ])('accepts a recent date signed %s', (_when, read) => {
      expect(checkFieldFormat(read, recentDateField, TODAY)).toEqual({ value: read });
    });

    it.each([
      ['in the future', '03/12/2026', 'futureDate'],
      ['more than six months ago', '01/06/2026', 'oldDate'],
      ['years ago, as when 2026 is misread as 2020', '19/11/2020', 'oldDate'],
    ])('flags a recent date %s', (_when, read, problem) => {
      expect(checkFieldFormat(read, recentDateField, TODAY)).toEqual({ value: read, problem });
    });

    it('uses the number of months back the form’s date window sets', () => {
      const lastYearField = {
        fieldType: 'date',
        format: dateWindowFormat({ maxAgeMonths: 12, allowsFutureDates: false }),
      } as const;

      expect(checkFieldFormat('01/06/2026', lastYearField, TODAY)).toEqual({ value: '01/06/2026' });
      expect(checkFieldFormat('01/12/2025', lastYearField, TODAY).problem).toBe('oldDate');
    });

    it('accepts a future date, and any past date, when the window allows them', () => {
      const anyDateField = {
        fieldType: 'date',
        format: dateWindowFormat({ allowsFutureDates: true }),
      } as const;

      expect(checkFieldFormat('03/12/2030', anyDateField, TODAY)).toEqual({ value: '03/12/2030' });
      expect(checkFieldFormat('19/11/1990', anyDateField, TODAY)).toEqual({ value: '19/11/1990' });
    });
  });
});
