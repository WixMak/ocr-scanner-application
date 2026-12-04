const MILLISECONDS_PER_SECOND = 1000;
const MAX_SECOND_FRACTION_DIGITS = 1;

export const formatDurationInSeconds = (durationMs: number, locale: string): string =>
  new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'second',
    unitDisplay: 'narrow',
    maximumFractionDigits: MAX_SECOND_FRACTION_DIGITS,
  }).format(durationMs / MILLISECONDS_PER_SECOND);
