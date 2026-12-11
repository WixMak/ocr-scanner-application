import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { z } from 'zod';

export const BACKEND_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ENV_FILE_PATH = join(BACKEND_ROOT, '.env');
const ENV_PREFIX = 'OCR_';
const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
// Forms got no faster beyond 4 workers on the reading set; one core stays free for the server.
const MOST_USEFUL_ALIGNMENT_WORKERS = 4;
const DEFAULT_ALIGNMENT_WORKER_COUNT = Math.max(
  Math.min(availableParallelism() - 1, MOST_USEFUL_ALIGNMENT_WORKERS),
  1,
);
const TRUE_WORDS = new Set(['true', '1', 'yes', 'on', 'y', 't']);
const FALSE_WORDS = new Set(['false', '0', 'no', 'off', 'n', 'f']);

type Environment = Readonly<Record<string, string | undefined>>;

const flagSchema = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .refine((value) => TRUE_WORDS.has(value) || FALSE_WORDS.has(value), 'Expected true or false')
  .transform((value) => TRUE_WORDS.has(value));

const jsonListSchema = z
  .string()
  .transform((value, context): unknown => {
    try {
      return JSON.parse(value);
    } catch {
      context.addIssue({ code: 'custom', message: 'Expected a JSON list' });
      return z.NEVER;
    }
  })
  .pipe(z.array(z.string()));

const settingsSchema = z.object({
  dataDir: z.string().default(join(BACKEND_ROOT, 'data')),
  corsOrigins: jsonListSchema.default(['http://localhost:5173', 'http://127.0.0.1:5173']),
  maxUploadBytes: z.coerce.number().int().positive().default(DEFAULT_MAX_UPLOAD_BYTES),
  // The PaddleOCR reading setup: an ONNX recognition model and the dictionary it was trained with.
  // This one reads Chinese...
  paddleModelPath: z.string().default(join(BACKEND_ROOT, 'models', 'paddle', 'PP-OCRv6_medium_rec.onnx')),
  paddleDictionaryPath: z.string().default(join(BACKEND_ROOT, 'models', 'paddle', 'ppocrv6_dict.txt')),
  // A text detection model that finds the lines of writing in each field, so a field written on
  // several lines is read line by line. Without the file, the blank form's ruled lines are used.
  paddleDetectionModelPath: z
    .string()
    .default(join(BACKEND_ROOT, 'models', 'paddle', 'PP-OCRv6_small_det.onnx')),
  // ...and this one reads digits and English.
  paddleEnglishModelPath: z
    .string()
    .default(join(BACKEND_ROOT, 'models', 'paddle', 'en_PP-OCRv5_mobile_rec_infer.onnx')),
  paddleEnglishDictionaryPath: z
    .string()
    .default(join(BACKEND_ROOT, 'models', 'paddle', 'ppocrv5_en_dict.txt')),
  // An oMLX server and the model id it serves read comb fields (one box per character) when both
  // are set; otherwise paddleModelPath does.
  combOmlxUrl: z.url().optional(),
  combOmlxModel: z.string().min(1).optional(),
  combOmlxApiKey: z.string().min(1).optional(),
  // Holds box-classifier.onnx and box-classifier.json, as exported by box-classifier's training.
  boxClassifierModelDir: z.string().default(join(BACKEND_ROOT, 'models', 'box-classifier')),
  confidenceThreshold: z.coerce.number().default(0.85),
  fieldReadConcurrency: z.coerce.number().int().positive().default(4),
  alignmentWorkerCount: z.coerce.number().int().positive().default(DEFAULT_ALIGNMENT_WORKER_COUNT),
  // Development only: sends each page as uploaded with the extraction, to check straightening.
  showStraighteningPreview: flagSchema.default(false),
}).refine(
  (settings) =>
    (settings.combOmlxUrl === undefined) === (settings.combOmlxModel === undefined),
  'Set both OCR_COMB_OMLX_URL and OCR_COMB_OMLX_MODEL, or neither',
);

export type Settings = z.output<typeof settingsSchema>;

const SETTING_NAMES = settingsSchema.keyof().options;

const toEnvName = (settingName: string): string =>
  ENV_PREFIX + settingName.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();

const readEnvFile = (): Environment =>
  existsSync(ENV_FILE_PATH) ? parseEnv(readFileSync(ENV_FILE_PATH, 'utf-8')) : {};

/**
 * With no environment given, process environment variables win over `backend/.env`, which wins
 * over the defaults. A given environment is used on its own, so tests never see a local `.env`.
 */
export const readSettings = (environment?: Environment): Settings => {
  const merged: Environment = environment ?? { ...readEnvFile(), ...process.env };
  const rawSettings = Object.fromEntries(
    SETTING_NAMES.map((settingName) => [settingName, merged[toEnvName(settingName)]]),
  );
  return settingsSchema.parse(rawSettings);
};

let cachedSettings: Settings | undefined;

export const getSettings = (): Settings => {
  cachedSettings ??= readSettings();
  return cachedSettings;
};
