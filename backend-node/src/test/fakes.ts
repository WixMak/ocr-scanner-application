import type { Raster } from '../imaging/raster.js';
import type {
  CropReader,
  FieldReading,
  FieldValueReader,
  ReadCropOptions,
  Reading,
} from '../ocr/types.js';
import type { FieldStatus, FieldType, FixedFieldFormat } from '../schemas.js';
import type { BlankFormFieldDetector, DetectedSlot } from '../services/fieldDetection.js';

export const createFakeFieldDetector = (slots: DetectedSlot[]): BlankFormFieldDetector => ({
  detectFields: () => slots,
});

export type FakeCropReader = CropReader & { callCount: number; readOptions: ReadCropOptions[] };

export const createFakeCropReader = ({
  name,
  text,
  confidence,
  durationMs = 0,
}: {
  name: string;
  text: string;
  confidence: number;
  durationMs?: number;
}): FakeCropReader => {
  const reader: FakeCropReader = {
    name,
    callCount: 0,
    readOptions: [],
    read: async (_crop, options = {}): Promise<Reading> => {
      reader.callCount += 1;
      reader.readOptions.push(options);
      return { engine: name, text, confidence, durationMs };
    },
  };
  return reader;
};

export type FakeFieldReader = FieldValueReader & {
  readonly value: string;
  readonly durationMs: number;
  fieldTypes: FieldType[];
  crops: Raster[];
  linesKeptCrops: Raster[];
  formats: (FixedFieldFormat | undefined)[];
};

type FakeFieldReaderOptions = {
  value?: string;
  confidence?: number;
  status?: FieldStatus;
  durationMs?: number;
};

export const createFakeFieldReader = ({
  value = 'Chan Tai Man',
  confidence = 0.97,
  status = 'confirmed',
  durationMs = 1200,
}: FakeFieldReaderOptions = {}): FakeFieldReader => {
  const reader: FakeFieldReader = {
    value,
    durationMs,
    fieldTypes: [],
    crops: [],
    linesKeptCrops: [],
    formats: [],
    readField: async (
      crop,
      fieldType,
      { linesKeptCrop, format } = {},
    ): Promise<FieldReading> => {
      reader.fieldTypes.push(fieldType);
      reader.crops.push(crop);
      reader.formats.push(format);
      if (linesKeptCrop !== undefined) {
        reader.linesKeptCrops.push(linesKeptCrop);
      }
      return {
        value,
        confidence,
        status,
        readings: [{ engine: 'fake', text: value, confidence, durationMs }],
      };
    },
  };
  return reader;
};
