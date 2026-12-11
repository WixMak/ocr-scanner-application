import { BoxClassifierUnavailableError } from '../shared/errors.js';
import type { Raster, RowRange } from '../shared/raster.js';
import type { BoxClassifier, WrittenBoxCheck } from '../boxChecks/boxClassifier.js';
import type {
  CropReader,
  FieldReading,
  FieldValueReader,
  ReadCropOptions,
  Reading,
} from '../reading/types.js';
import type {
  BoundingBox,
  FieldStatus,
  FieldType,
  FormatRule,
  HeadResult,
  TickState,
  WritingLines,
} from '../shared/schemas.js';
import type { BlankFormFieldDetector, DetectedSlot } from '../templates/fieldDetection.js';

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
      return { engine: name, model: `${name}-model`, text, confidence, durationMs };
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
  formats: (FormatRule | undefined)[];
  combFieldAnswers: (boolean | undefined)[];
  writingLineBands: (readonly RowRange[] | undefined)[];
};

type FakeFieldReaderOptions = {
  value?: string;
  confidence?: number;
  status?: FieldStatus;
  durationMs?: number;
  fellBackFrom?: string;
  writingLines?: WritingLines;
};

export const createFakeFieldReader = ({
  value = 'Chan Tai Man',
  confidence = 0.97,
  status = 'confirmed',
  durationMs = 1200,
  fellBackFrom,
  writingLines,
}: FakeFieldReaderOptions = {}): FakeFieldReader => {
  const reader: FakeFieldReader = {
    value,
    durationMs,
    fieldTypes: [],
    crops: [],
    linesKeptCrops: [],
    formats: [],
    combFieldAnswers: [],
    writingLineBands: [],
    readField: async (
      crop,
      fieldType,
      { linesKeptCrop, format, isCombField, writingLineBands } = {},
    ): Promise<FieldReading> => {
      reader.fieldTypes.push(fieldType);
      reader.crops.push(crop);
      reader.formats.push(format);
      reader.combFieldAnswers.push(isCombField);
      reader.writingLineBands.push(writingLineBands);
      if (linesKeptCrop !== undefined) {
        reader.linesKeptCrops.push(linesKeptCrop);
      }
      return {
        value,
        confidence,
        status,
        readings: [
          {
            engine: 'fake',
            model: 'fake-model',
            fellBackFrom,
            text: value,
            confidence,
            durationMs,
            writingLines,
          },
        ],
      };
    },
  };
  return reader;
};

export const FAKE_WRITTEN_BOX_CHECK: WrittenBoxCheck = {
  kind: 'written',
  state: { label: 'normal', confidence: 0.99 },
  script: { label: 'english', confidence: 0.95 },
};
export const FAKE_TICK_CHECK: HeadResult<TickState> = { label: 'ticked', confidence: 0.98 };

export type FakeBoxClassifier = BoxClassifier & { checkedBoxes: BoundingBox[] };

/** Gives the same answer for every box; one that cannot load its model fails every check. */
export const createFakeBoxClassifier = ({
  isUnavailable = false,
}: { isUnavailable?: boolean } = {}): FakeBoxClassifier => {
  const checkedBoxes: BoundingBox[] = [];
  const check = <Answer>(box: BoundingBox, answer: Answer): Promise<Answer> => {
    if (isUnavailable) {
      return Promise.reject(new BoxClassifierUnavailableError('/missing/box-classifier'));
    }
    checkedBoxes.push(box);
    return Promise.resolve(answer);
  };
  return {
    checkedBoxes,
    checkWrittenBox: (_page, box) => check(box, FAKE_WRITTEN_BOX_CHECK),
    checkTickBox: (_page, box) => check(box, FAKE_TICK_CHECK),
  };
};
