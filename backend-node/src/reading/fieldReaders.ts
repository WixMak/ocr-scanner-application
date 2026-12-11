import { CombModelUnavailableError } from '../shared/errors.js';
import type { Raster } from '../shared/raster.js';
import type { FieldType } from '../shared/schemas.js';
import { allowedCharactersFor } from './allowedCharacters.js';
import type {
  CropReader,
  FieldReading,
  FieldValueReader,
  ReadFieldOptions,
  Reading,
} from './types.js';

/**
 * Reads every field once with one engine that cannot answer questions, so crossed-out writing is
 * not looked for and a value that does not fit its format is not read again. The engine picks
 * only characters the field's type and format allow, such as digits in an account number.
 */
export const createSingleEngineFieldReader = ({
  engine,
  confidenceThreshold,
}: {
  engine: CropReader;
  confidenceThreshold: number;
}): FieldValueReader => ({
  readField: async (
    crop: Raster,
    fieldType: FieldType,
    { format, writingLineBands }: ReadFieldOptions = {},
  ): Promise<FieldReading> => {
    const allowedCharacters = allowedCharactersFor(fieldType, format);
    return toFieldReadingAtThreshold(
      await engine.read(crop, { allowedCharacters, writingLineBands }),
      confidenceThreshold,
    );
  },
});

// The comb model reads a date only as separate day, month and year boxes, never with separators.
const holdsDate = (fieldType: FieldType, { format }: ReadFieldOptions): boolean =>
  fieldType === 'date' || format?.kind === 'dateWindow';

const isReadByCombEngine = (fieldType: FieldType, options: ReadFieldOptions): boolean =>
  options.isCombField === true && !holdsDate(fieldType, options);

const markFellBackFrom = (engineName: string, fieldReading: FieldReading): FieldReading => ({
  ...fieldReading,
  readings: fieldReading.readings.map((reading) => ({ ...reading, fellBackFrom: engineName })),
});

/**
 * Reads comb fields with one engine and every other field with another, each as above. Date
 * fields, and comb fields while the comb engine's server does not answer, go to the other engine;
 * such a comb field's readings name the comb engine as the one it fell back from.
 */
export const createCombRoutedFieldReader = ({
  combEngine,
  otherEngine,
  confidenceThreshold,
}: {
  combEngine: CropReader;
  otherEngine: CropReader;
  confidenceThreshold: number;
}): FieldValueReader => {
  const combReader = createSingleEngineFieldReader({ engine: combEngine, confidenceThreshold });
  const otherReader = createSingleEngineFieldReader({ engine: otherEngine, confidenceThreshold });

  const readCombField: FieldValueReader['readField'] = async (crop, fieldType, options) => {
    try {
      return await combReader.readField(crop, fieldType, options);
    } catch (error) {
      if (!(error instanceof CombModelUnavailableError)) {
        throw error;
      }
      return markFellBackFrom(
        combEngine.name,
        await otherReader.readField(crop, fieldType, options),
      );
    }
  };

  return {
    readField: (crop, fieldType, options = {}) => {
      const readField = isReadByCombEngine(fieldType, options)
        ? readCombField
        : otherReader.readField;
      return readField(crop, fieldType, options);
    },
  };
};

const toFieldReadingAtThreshold =(reading: Reading, confidenceThreshold: number): FieldReading => {
  const isConfident = reading.text !== '' && reading.confidence >= confidenceThreshold;
  return {
    value: reading.text,
    confidence: reading.confidence,
    status: isConfident ? 'confirmed' : 'review',
    readings: [reading],
  };
};
