import { z } from 'zod';
import type { FieldFormat, FixedFieldFormat, FormFormat } from '../shared/schemas.js';

// Templates saved before formats were split into common and form formats keep them on each field
// as hkid, digits or recentDate. They are upgraded as they are read, and saved in the new shape.

const LEGACY_RECENT_DATE: FormFormat = {
  id: 'legacy-recent-date',
  name: 'Recent date',
  kind: 'dateWindow',
  maxAgeMonths: 6,
  allowsFutureDates: false,
};
const LEGACY_DIGITS_ID_PREFIX = 'legacy-digits';
const LEGACY_DIGITS_NAME = 'Digits';
const NO_LIMIT = 'any';

const legacyFixedFormatSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hkid') }),
  z.object({
    kind: z.literal('digits'),
    minLength: z.number().int().positive().optional(),
    maxLength: z.number().int().positive().optional(),
  }),
  z.object({ kind: z.literal('recentDate') }),
]);

const legacyFieldFormatSchema = z.union([
  legacyFixedFormatSchema,
  z.object({
    kind: z.literal('followsChoice'),
    choiceFieldId: z.string(),
    formatsByOption: z.record(z.string(), legacyFixedFormatSchema),
  }),
]);

/** A template saved in the new shape always has its own formats, even when there are none. */
const legacyTemplateSchema = z.looseObject({
  formats: z.never().optional(),
  fields: z.array(z.looseObject({ format: legacyFieldFormatSchema.optional() })),
});

type LegacyFixedFormat = z.infer<typeof legacyFixedFormatSchema>;
type LegacyFieldFormat = z.infer<typeof legacyFieldFormatSchema>;
type LegacyDigitsFormat = Extract<LegacyFixedFormat, { kind: 'digits' }>;

const describeDigitLengths = ({ minLength, maxLength }: LegacyDigitsFormat): string =>
  `${minLength ?? NO_LIMIT}-${maxLength ?? NO_LIMIT}`;

/** Fields with the same digit lengths share one form format. */
const toDigitsFormFormat = (format: LegacyDigitsFormat): FormFormat => {
  const lengths = describeDigitLengths(format);
  return {
    id: `${LEGACY_DIGITS_ID_PREFIX}-${lengths}`,
    name: `${LEGACY_DIGITS_NAME} ${lengths}`,
    kind: 'digits',
    minLength: format.minLength,
    maxLength: format.maxLength,
  };
};

/** Each upgraded format, and the form format it now refers to, if any. */
type UpgradedFormat = { format: FixedFieldFormat; formFormat?: FormFormat };

const hasNoDigitLengths = (format: LegacyFixedFormat): boolean =>
  format.kind === 'digits' && format.minLength === undefined && format.maxLength === undefined;

const upgradeFixedFormat = (format: LegacyFixedFormat): UpgradedFormat => {
  if (format.kind === 'hkid') {
    return { format: { kind: 'common', name: 'hkid' } };
  }
  if (hasNoDigitLengths(format)) {
    return { format: { kind: 'common', name: 'digitsOnly' } };
  }
  const formFormat = format.kind === 'digits' ? toDigitsFormFormat(format) : LEGACY_RECENT_DATE;
  return { format: { kind: 'form', formFormatId: formFormat.id }, formFormat };
};

type UpgradedFieldFormat = { format: FieldFormat; formFormats: FormFormat[] };

const upgradeFieldFormat = (format: LegacyFieldFormat): UpgradedFieldFormat => {
  if (format.kind !== 'followsChoice') {
    const { format: upgraded, formFormat } = upgradeFixedFormat(format);
    return { format: upgraded, formFormats: formFormat ? [formFormat] : [] };
  }
  const upgradedOptions = Object.entries(format.formatsByOption).map(
    ([optionId, optionFormat]) => [optionId, upgradeFixedFormat(optionFormat)] as const,
  );
  return {
    format: {
      ...format,
      formatsByOption: Object.fromEntries(
        upgradedOptions.map(([optionId, upgraded]) => [optionId, upgraded.format]),
      ),
    },
    formFormats: upgradedOptions.flatMap(([, upgraded]) =>
      upgraded.formFormat ? [upgraded.formFormat] : [],
    ),
  };
};

const uniqueById = (formats: readonly FormFormat[]): FormFormat[] => [
  ...new Map(formats.map((format) => [format.id, format])).values(),
];

/**
 * Moves a stored template's old field formats into the new shape: HKID and digits of any length
 * become common formats, and digits with lengths and recent date become form formats. Any other content is returned as it was.
 */
export const upgradeLegacyFormats = (storedTemplate: unknown): unknown => {
  const parsed = legacyTemplateSchema.safeParse(storedTemplate);
  if (!parsed.success) {
    return storedTemplate;
  }
  const upgradedFields = parsed.data.fields.map((field) => {
    if (field.format === undefined) {
      return { field, formFormats: [] };
    }
    const { format, formFormats } = upgradeFieldFormat(field.format);
    return { field: { ...field, format }, formFormats };
  });
  return {
    ...parsed.data,
    formats: uniqueById(upgradedFields.flatMap(({ formFormats }) => formFormats)),
    fields: upgradedFields.map(({ field }) => field),
  };
};
