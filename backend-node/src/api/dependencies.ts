import { getSettings, type Settings } from '../config.js';
import { createWorkerFieldAligner, type FieldAligner } from '../imaging/fieldAlignmentPool.js';
import { createSingleEngineFieldReader } from '../ocr/fieldReaders.js';
import { loadPaddleRecognizer } from '../ocr/paddleModel.js';
import {
  createPaddleRecognitionEngine,
  type PaddleModelPaths,
  type PaddleRecognizer,
} from '../ocr/paddleRecognition.js';
import type { CropReader, FieldValueReader } from '../ocr/types.js';
import { openCvFieldDetector, type BlankFormFieldDetector } from '../services/fieldDetection.js';
import { TemplateStore } from '../services/templateStore.js';

type LoadRecognizer = (paths: PaddleModelPaths) => Promise<PaddleRecognizer>;

export type AppDependencies = {
  settings: Settings;
  store: TemplateStore;
  detector: BlankFormFieldDetector;
  printedTextReader: CropReader;
  reader: FieldValueReader;
  fieldAligner: FieldAligner;
  /** Whether the reading model and its dictionary can be loaded. */
  isReadingModelReady: () => Promise<boolean>;
};

const toPaddleModelPaths = (settings: Settings): PaddleModelPaths => ({
  modelPath: settings.paddleModelPath,
  dictionaryPath: settings.paddleDictionaryPath,
});

/** Reads handwritten values, and the printed labels and headings of a blank form. */
export const createPaddleEngine = (
  settings: Settings,
  loadRecognizer: LoadRecognizer = loadPaddleRecognizer,
): CropReader =>
  createPaddleRecognitionEngine({ ...toPaddleModelPaths(settings), loadRecognizer });

export const createFieldValueReader = (
  settings: Settings,
  loadRecognizer: LoadRecognizer = loadPaddleRecognizer,
): FieldValueReader =>
  createSingleEngineFieldReader({
    engine: createPaddleEngine(settings, loadRecognizer),
    confidenceThreshold: settings.confidenceThreshold,
  });

export const createReadingModelCheck =
  (settings: Settings, loadRecognizer: LoadRecognizer = loadPaddleRecognizer) =>
  async (): Promise<boolean> => {
    try {
      await loadRecognizer(toPaddleModelPaths(settings));
      return true;
    } catch {
      return false;
    }
  };

export const createDefaultDependencies = (settings: Settings = getSettings()): AppDependencies => ({
  settings,
  store: new TemplateStore(settings.dataDir),
  detector: openCvFieldDetector,
  printedTextReader: createPaddleEngine(settings),
  reader: createFieldValueReader(settings),
  fieldAligner: createWorkerFieldAligner({ workerCount: settings.alignmentWorkerCount }),
  isReadingModelReady: createReadingModelCheck(settings),
});
