import { getSettings, type Settings } from '../app/config.js';
import { createWorkerFieldAligner, type FieldAligner } from '../fields/fieldAlignmentPool.js';
import { createBoxClassifier, type BoxClassifier } from '../boxChecks/boxClassifier.js';
import { loadBoxClassifierModel } from '../boxChecks/boxClassifierModel.js';
import { createCombRoutedFieldReader, createSingleEngineFieldReader } from '../reading/fieldReaders.js';
import { createOmlxRecognitionEngine, type OmlxConnection } from '../reading/omlxRecognition.js';
import { createWritingLineFinder, type DetectionModel } from '../reading/paddleDetection.js';
import { loadPaddleDetector, loadPaddleRecognizer } from '../reading/paddleModel.js';
import {
  createPaddleRecognitionEngine,
  type PaddleModelPaths,
  type PaddleRecognizer,
} from '../reading/paddleRecognition.js';
import type { CropReader, FieldValueReader } from '../reading/types.js';
import { openCvFieldDetector, type BlankFormFieldDetector } from '../templates/fieldDetection.js';
import { TemplateStore } from '../templates/templateStore.js';

type LoadRecognizer = (paths: PaddleModelPaths) => Promise<PaddleRecognizer>;
type LoadDetector = (modelPath: string) => Promise<DetectionModel>;

export type AppDependencies = {
  settings: Settings;
  store: TemplateStore;
  detector: BlankFormFieldDetector;
  printedTextReader: CropReader;
  reader: FieldValueReader;
  fieldAligner: FieldAligner;
  /** Checks each field box for display only; see `ExtractionSources.boxClassifier`. */
  boxClassifier: BoxClassifier;
  /** Whether the reading model and its dictionary can be loaded. */
  isReadingModelReady: () => Promise<boolean>;
};

const toPaddleModelPaths = (settings: Settings): PaddleModelPaths => ({
  modelPath: settings.paddleModelPath,
  dictionaryPath: settings.paddleDictionaryPath,
});

const toCombOmlxConnection = ({
  combOmlxUrl,
  combOmlxModel,
  combOmlxApiKey,
}: Settings): OmlxConnection | undefined => {
  if (combOmlxUrl === undefined || combOmlxModel === undefined) {
    return undefined;
  }
  return { url: combOmlxUrl, model: combOmlxModel, apiKey: combOmlxApiKey };
};

/** Reads handwritten values, and the printed labels and headings of a blank form. */
export const createPaddleEngine = (
  settings: Settings,
  loadRecognizer: LoadRecognizer = loadPaddleRecognizer,
): CropReader =>
  createPaddleRecognitionEngine({ ...toPaddleModelPaths(settings), loadRecognizer });

/** Reads handwritten values like `createPaddleEngine`, line by line where it finds several. */
export const createValuePaddleEngine = (
  settings: Settings,
  loadRecognizer: LoadRecognizer = loadPaddleRecognizer,
  loadDetector: LoadDetector = loadPaddleDetector,
): CropReader =>
  createPaddleRecognitionEngine({
    ...toPaddleModelPaths(settings),
    loadRecognizer,
    findWritingLines: createWritingLineFinder({
      modelPath: settings.paddleDetectionModelPath,
      loadDetector,
    }),
  });

/** Reads comb fields, when an oMLX server for them is set. */
const createCombEngine = (settings: Settings): CropReader | undefined => {
  const connection = toCombOmlxConnection(settings);
  return connection === undefined ? undefined : createOmlxRecognitionEngine(connection);
};

/** The engines that read field values, to load before the first form. */
export const createReadingEngines = (
  settings: Settings,
  loadRecognizer: LoadRecognizer = loadPaddleRecognizer,
  loadDetector: LoadDetector = loadPaddleDetector,
): CropReader[] => {
  const combEngine = createCombEngine(settings);
  const engine = createValuePaddleEngine(settings, loadRecognizer, loadDetector);
  return combEngine === undefined ? [engine] : [engine, combEngine];
};

/** Comb fields are read by the oMLX comb model when one is set, and with the main model until then. */
export const createFieldValueReader = (
  settings: Settings,
  loadRecognizer: LoadRecognizer = loadPaddleRecognizer,
  loadDetector: LoadDetector = loadPaddleDetector,
): FieldValueReader => {
  const engine = createValuePaddleEngine(settings, loadRecognizer, loadDetector);
  const combEngine = createCombEngine(settings);
  const { confidenceThreshold } = settings;
  if (combEngine === undefined) {
    return createSingleEngineFieldReader({ engine, confidenceThreshold });
  }
  return createCombRoutedFieldReader({ combEngine, otherEngine: engine, confidenceThreshold });
};

/**
 * Ready when the main model loads. The comb model is left out: comb fields fall back to the main
 * model while its server is down, and the startup warm-up logs whether it answered.
 */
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
  boxClassifier: createBoxClassifier({
    modelDir: settings.boxClassifierModelDir,
    loadModel: loadBoxClassifierModel,
  }),
  isReadingModelReady: createReadingModelCheck(settings),
});
