import type { Raster } from '../imaging/raster.js';
import type { BoundingBox, FieldStatus, FieldType, FixedFieldFormat } from '../schemas.js';
import type { AllowedCharacters } from './allowedCharacters.js';

export type TextLine = {
  text: string;
  confidence: number;
  box: BoundingBox;
};

export type Reading = {
  engine: string;
  /** Which of the engine's models read it, such as the model file's name. */
  model: string;
  /** The engine that should have read the field but did not answer. */
  fellBackFrom?: string;
  text: string;
  confidence: number;
  durationMs: number;
};

export type FieldReading = {
  value: string;
  confidence: number;
  status: FieldStatus;
  readings: Reading[];
};

export type ReadCropOptions = {
  /** When given, the reader picks only from these characters; otherwise from any it knows. */
  allowedCharacters?: AllowedCharacters;
};

export type CropReader = {
  readonly name: string;
  read: (crop: Raster, options?: ReadCropOptions) => Promise<Reading>;
};

export type ReadFieldOptions = {
  /** The field with only its printed text erased: underlines, box borders and comb cells left in. */
  linesKeptCrop?: Raster;
  /** The format in force for this form, once any choice it follows is known. */
  format?: FixedFieldFormat;
  /** The blank form prints walls between character cells across the field. */
  isCombField?: boolean;
};

export type FieldValueReader = {
  readField: (
    crop: Raster,
    fieldType: FieldType,
    options?: ReadFieldOptions,
  ) => Promise<FieldReading>;
};
