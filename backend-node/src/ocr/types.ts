import type { Raster, RowRange } from '../imaging/raster.js';
import type {
  BoundingBox,
  FieldStatus,
  FieldType,
  FixedFieldFormat,
  WritingLines,
} from '../schemas.js';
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
  /** How the engine split the crop into lines of writing; left out by engines that read it whole. */
  writingLines?: WritingLines;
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
  /** Rows of the crop that each hold one line of writing; with two or more, each line is read alone. */
  writingLineBands?: readonly RowRange[];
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
  /** Rows of the crop between the blank form's lines across the field, each holding one line of writing. */
  writingLineBands?: readonly RowRange[];
};

export type FieldValueReader = {
  readField: (
    crop: Raster,
    fieldType: FieldType,
    options?: ReadFieldOptions,
  ) => Promise<FieldReading>;
};
