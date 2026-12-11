import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import dayjs from 'dayjs';
import type { FieldAligner } from '../src/fields/fieldAlignmentPool.js';
import { encodePng, loadPageImages } from '../src/pages/page.js';
import type { Raster } from '../src/shared/raster.js';
import { cropToWriting } from '../src/fields/writingBox.js';
import type { FieldReading, FieldValueReader } from '../src/reading/types.js';
import type { ExtractedField, FieldType } from '../src/shared/schemas.js';
import { extractFormValues } from '../src/flows/formProcessing.js';
import type { TemplateStore } from '../src/templates/templateStore.js';
import { InvalidReadingCaseError, type ReadingCase } from './readingSet.js';

export const GOLDEN_ROWS_FILE = 'golden.jsonl';
export const GOLDEN_MANIFEST_FILE = 'manifest.json';
const CROPS_DIR = 'crops';
const GOLDEN_SOURCE = 'scan';
const CROP_RECORDER_ENGINE = 'golden-crop-recorder';
const WRITTEN_FIELD_TYPES: readonly FieldType[] = ['text', 'number', 'date'];

export type SkipReason = 'left blank' | 'not a written field' | 'app found no writing';

export type GoldenCrop = {
  key: string;
  fieldType: FieldType;
  label: string;
  crop: Raster;
};

/** The crops the reader was given for one field: as read, and with the printed lines left in. */
type RecordedCrops = { erased: Raster; linesKept: Raster | undefined };

export type SkippedField = { key: string; reason: SkipReason };

export type GoldenCase = {
  caseName: string;
  templateName: string;
  scanSha256: string;
  isLinesKept: boolean;
  crops: GoldenCrop[];
  skipped: SkippedField[];
};

export class GoldenSetFolderNotEmptyError extends Error {
  constructor(outDir: string) {
    super(
      `${outDir} is not empty: a golden set is written once into a new folder and never changed.`,
    );
    this.name = 'GoldenSetFolderNotEmptyError';
  }
}

type CropRecorder = {
  reader: FieldValueReader;
  cropsFor: (field: ExtractedField) => RecordedCrops | undefined;
};

/**
 * A reader that keeps each crop it is given instead of reading it. Its reading text is a token
 * naming the crop, so every field leads back to its own crop however the fields were scheduled.
 */
const createCropRecorder = (): CropRecorder => {
  const cropsByToken = new Map<string, RecordedCrops>();
  const reader: FieldValueReader = {
    readField: async (crop, _fieldType, options): Promise<FieldReading> => {
      const token = `crop-${cropsByToken.size}`;
      cropsByToken.set(token, { erased: crop, linesKept: options?.linesKeptCrop });
      return {
        value: token,
        confidence: 0,
        status: 'review',
        readings: [
          {
            engine: CROP_RECORDER_ENGINE,
            model: CROP_RECORDER_ENGINE,
            text: token,
            confidence: 0,
            durationMs: 0,
          },
        ],
      };
    },
  };
  const cropsFor = (field: ExtractedField): RecordedCrops | undefined => {
    const recorded = field.readings.find((reading) => reading.engine === CROP_RECORDER_ENGINE);
    return recorded === undefined ? undefined : cropsByToken.get(recorded.text);
  };
  return { reader, cropsFor };
};

const linesKeptCropOf = (recordedCrops: RecordedCrops | undefined): Raster | undefined =>
  recordedCrops?.linesKept === undefined
    ? undefined
    : cropToWriting(recordedCrops.linesKept, recordedCrops.erased);

const sha256Of = (filePath: string): string =>
  createHash('sha256').update(readFileSync(filePath)).digest('hex');

const skipReasonFor = (field: ExtractedField, expectedValue: string): SkipReason | undefined => {
  if (expectedValue === '') {
    return 'left blank';
  }
  return WRITTEN_FIELD_TYPES.includes(field.fieldType) ? undefined : 'not a written field';
};

/**
 * Extract the scan as the app does and keep, for each listed field, the crop its reader is given:
 * with the form's print erased, or with `shouldKeepLines` the crop with only printed text erased,
 * cut to the writing as the Paddle reader cuts it (the lines would otherwise count as writing).
 */
export const cutGoldenCase = async (
  readingCase: ReadingCase,
  {
    store,
    fieldReadConcurrency,
    fieldAligner,
    shouldKeepLines,
  }: {
    store: TemplateStore;
    fieldReadConcurrency: number;
    fieldAligner: FieldAligner;
    shouldKeepLines: boolean;
  },
): Promise<GoldenCase> => {
  const template = await store.get(readingCase.templateId);
  const recorder = createCropRecorder();
  const result = await extractFormValues(await loadPageImages(readFileSync(readingCase.scanPath)), {
    template,
    blankPages: await store.loadBlankPages(template),
    reader: recorder.reader,
    fieldReadConcurrency,
    fieldAligner,
  });
  const fieldsByKey = new Map(result.fields.map((field) => [field.key, field]));
  const goldenCase: GoldenCase = {
    caseName: readingCase.name,
    templateName: template.name,
    scanSha256: sha256Of(readingCase.scanPath),
    isLinesKept: shouldKeepLines,
    crops: [],
    skipped: [],
  };
  for (const [key, expectedValue] of Object.entries(readingCase.expectedValues)) {
    const field = fieldsByKey.get(key);
    if (field === undefined) {
      throw new InvalidReadingCaseError(
        readingCase.name,
        `template '${template.name}' has no field '${key}'`,
      );
    }
    const skipReason = skipReasonFor(field, expectedValue);
    if (skipReason !== undefined) {
      goldenCase.skipped.push({ key, reason: skipReason });
      continue;
    }
    const recordedCrops = recorder.cropsFor(field);
    const crop = shouldKeepLines ? linesKeptCropOf(recordedCrops) : recordedCrops?.erased;
    if (crop === undefined) {
      goldenCase.skipped.push({ key, reason: 'app found no writing' });
      continue;
    }
    goldenCase.crops.push({
      key,
      fieldType: field.fieldType,
      label: expectedValue,
      crop,
    });
  }
  return goldenCase;
};

const cropPath = (caseName: string, key: string): string => `${CROPS_DIR}/${caseName}/${key}.png`;

const isFolderWithFiles = (folder: string): boolean =>
  existsSync(folder) && readdirSync(folder).length > 0;

/** Write the crops, one `golden.jsonl` row per crop, and a manifest naming the version and scans. */
export const writeGoldenSet = async (
  outDir: string,
  { version, cases }: { version: string; cases: GoldenCase[] },
): Promise<number> => {
  if (isFolderWithFiles(outDir)) {
    throw new GoldenSetFolderNotEmptyError(outDir);
  }
  const rows: string[] = [];
  for (const goldenCase of cases) {
    mkdirSync(join(outDir, CROPS_DIR, goldenCase.caseName), {
      recursive: true,
    });
    for (const { key, fieldType, label, crop } of goldenCase.crops) {
      const image = cropPath(goldenCase.caseName, key);
      writeFileSync(join(outDir, image), await encodePng(crop));
      rows.push(
        JSON.stringify({
          image,
          label,
          form: goldenCase.templateName,
          key,
          fieldType,
          case: goldenCase.caseName,
          source: GOLDEN_SOURCE,
          scanSha256: goldenCase.scanSha256,
          linesKept: goldenCase.isLinesKept,
        }),
      );
    }
  }
  writeFileSync(join(outDir, GOLDEN_ROWS_FILE), rows.map((row) => `${row}\n`).join(''), 'utf-8');
  const manifest = {
    version,
    createdAt: dayjs().format(),
    source: GOLDEN_SOURCE,
    cropCount: rows.length,
    cases: cases.map(({ caseName, templateName, scanSha256, isLinesKept, skipped }) => ({
      name: caseName,
      templateName,
      scanSha256,
      linesKept: isLinesKept,
      skipped,
    })),
  };
  writeFileSync(
    join(outDir, GOLDEN_MANIFEST_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf-8',
  );
  return rows.length;
};
