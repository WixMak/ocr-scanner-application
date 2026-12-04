import type { Raster } from '../imaging/raster.js';
import type { FieldType } from '../schemas.js';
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
    { format }: ReadFieldOptions = {},
  ): Promise<FieldReading> => {
    const allowedCharacters = allowedCharactersFor(fieldType, format);
    return toFieldReadingAtThreshold(
      await engine.read(crop, { allowedCharacters }),
      confidenceThreshold,
    );
  },
});

const toFieldReadingAtThreshold = (reading: Reading, confidenceThreshold: number): FieldReading => {
  const isConfident = reading.text !== '' && reading.confidence >= confidenceThreshold;
  return {
    value: reading.text,
    confidence: reading.confidence,
    status: isConfident ? 'confirmed' : 'review',
    readings: [reading],
  };
};
