import { BoxClassifierUnavailableError } from '../shared/errors.js';
import type { Raster } from '../shared/raster.js';
import type { BoxClassifier } from './boxClassifier.js';
import type { BoxCheck, TemplateField } from '../shared/schemas.js';

/** What the box classifier sees in a field: the field's own box, or each option's tick box. */
const checkFieldBoxes = async (
  classifier: BoxClassifier,
  field: TemplateField,
  linedUpPage: Raster,
): Promise<BoxCheck> => {
  if (field.fieldType !== 'choice') {
    return classifier.checkWrittenBox(linedUpPage, field.box);
  }
  const options = await Promise.all(
    field.options.map(async (option) => ({
      optionId: option.id,
      label: option.label,
      tick: await classifier.checkTickBox(linedUpPage, option.box),
    })),
  );
  return { kind: 'choice', options };
};

/**
 * The box check of every field, by field id, on pages lined up with their blank forms. The checks
 * are only shown, never acted on, so a classifier that cannot be loaded leaves them all out.
 */
export const checkTemplateBoxes = async (
  classifier: BoxClassifier | undefined,
  fields: readonly TemplateField[],
  linedUpPageFor: (pageIndex: number) => Raster,
): Promise<ReadonlyMap<string, BoxCheck>> => {
  if (classifier === undefined) {
    return new Map();
  }
  try {
    const checks = await Promise.all(
      fields.map(
        async (field) =>
          [field.id, await checkFieldBoxes(classifier, field, linedUpPageFor(field.pageIndex))] as const,
      ),
    );
    return new Map(checks);
  } catch (error) {
    if (error instanceof BoxClassifierUnavailableError) {
      return new Map();
    }
    throw error;
  }
};
