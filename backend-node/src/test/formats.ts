import type { CommonFormat, CommonFormatName, FormFormat } from '../shared/schemas.js';

type DigitsFormFormat = Extract<FormFormat, { kind: 'digits' }>;
type PatternFormFormat = Extract<FormFormat, { kind: 'pattern' }>;
type DateWindowFormFormat = Extract<FormFormat, { kind: 'dateWindow' }>;

export const commonFormat = (name: CommonFormatName): CommonFormat => ({ kind: 'common', name });

export const digitsFormat = (
  lengths: Pick<DigitsFormFormat, 'minLength' | 'maxLength'> = {},
): DigitsFormFormat => ({ id: 'digits-format', name: 'Digits', kind: 'digits', ...lengths });

export const patternFormat = (pattern: string): PatternFormFormat => ({
  id: 'pattern-format',
  name: 'Code',
  kind: 'pattern',
  pattern,
});

export const dateWindowFormat = (
  window: Pick<DateWindowFormFormat, 'maxAgeMonths' | 'allowsFutureDates'>,
): DateWindowFormFormat => ({ id: 'date-window-format', name: 'Date window', kind: 'dateWindow', ...window });
