import { readFile } from 'node:fs/promises';
import {
  DETECTION_CHANNEL_COUNT,
  type DetectionInput,
  type DetectionModel,
  type TextProbabilityMap,
} from './paddleDetection.js';
import {
  COLOUR_CHANNEL_COUNT,
  MIN_MODEL_INPUT_WIDTH_PX,
  MODEL_INPUT_HEIGHT_PX,
  toModelCharacters,
  type ClassProbabilities,
  type ModelInput,
  type PaddleModelPaths,
  type PaddleRecognizer,
  type RecognitionModel,
} from './paddleRecognition.js';

const BATCH_SIZE = 1;

const loadedRecognizers = new Map<string, Promise<PaddleRecognizer>>();
const loadedDetectors = new Map<string, Promise<DetectionModel>>();

const loadRecognitionModel = async (modelPath: string): Promise<RecognitionModel> => {
  // Imported on first use, so the native runtime only loads when a scan is read with Paddle.
  const { InferenceSession, Tensor } = await import('onnxruntime-node');
  const session = await InferenceSession.create(modelPath);
  const [inputName] = session.inputNames;
  const [outputName] = session.outputNames;
  if (inputName === undefined || outputName === undefined) {
    throw new Error(`The model '${modelPath}' has no input or output.`);
  }

  const classify = async ({ pixels, width }: ModelInput): Promise<ClassProbabilities> => {
    const dims = [BATCH_SIZE, COLOUR_CHANNEL_COUNT, MODEL_INPUT_HEIGHT_PX, width];
    const outputs = await session.run({ [inputName]: new Tensor('float32', pixels, dims) });
    const output = outputs[outputName];
    const [, stepCount, classCount] = output?.dims ?? [];
    if (!(output?.data instanceof Float32Array) || stepCount === undefined || classCount === undefined) {
      throw new Error(`The model '${modelPath}' did not give character probabilities.`);
    }
    return { values: output.data, stepCount, classCount };
  };

  return { classify };
};

const blankModelInput = (): ModelInput => ({
  pixels: new Float32Array(COLOUR_CHANNEL_COUNT * MODEL_INPUT_HEIGHT_PX * MIN_MODEL_INPUT_WIDTH_PX),
  width: MIN_MODEL_INPUT_WIDTH_PX,
});

const loadRecognizer = async ({ modelPath, dictionaryPath }: PaddleModelPaths): Promise<PaddleRecognizer> => {
  const model = await loadRecognitionModel(modelPath);
  const { classCount } = await model.classify(blankModelInput());
  const characters = toModelCharacters(await readFile(dictionaryPath, 'utf-8'), classCount);
  return { model, characters };
};

/**
 * Loads each model once and shares it, so the warm-up and the readers use the same session. A
 * failed load is forgotten, so fixing the files and scanning again works without a restart.
 */
export const loadPaddleRecognizer = (paths: PaddleModelPaths): Promise<PaddleRecognizer> => {
  const key = `${paths.modelPath}\n${paths.dictionaryPath}`;
  const loaded = loadedRecognizers.get(key);
  if (loaded !== undefined) {
    return loaded;
  }
  const loading = loadRecognizer(paths);
  loadedRecognizers.set(key, loading);
  loading.catch(() => loadedRecognizers.delete(key));
  return loading;
};

const loadDetectionModel = async (modelPath: string): Promise<DetectionModel> => {
  const { InferenceSession, Tensor } = await import('onnxruntime-node');
  const session = await InferenceSession.create(modelPath);
  const [inputName] = session.inputNames;
  const [outputName] = session.outputNames;
  if (inputName === undefined || outputName === undefined) {
    throw new Error(`The model '${modelPath}' has no input or output.`);
  }

  const findText = async ({ pixels, height, width }: DetectionInput): Promise<TextProbabilityMap> => {
    const dims = [BATCH_SIZE, DETECTION_CHANNEL_COUNT, height, width];
    const outputs = await session.run({ [inputName]: new Tensor('float32', pixels, dims) });
    const output = outputs[outputName];
    const [, , mapHeight, mapWidth] = output?.dims ?? [];
    if (!(output?.data instanceof Float32Array) || mapHeight === undefined || mapWidth === undefined) {
      throw new Error(`The model '${modelPath}' did not give text probabilities.`);
    }
    return { values: output.data, height: mapHeight, width: mapWidth };
  };

  return { findText };
};

/** Loads each text detection model once and shares it; a failed load is forgotten, as above. */
export const loadPaddleDetector = (modelPath: string): Promise<DetectionModel> => {
  const loaded = loadedDetectors.get(modelPath);
  if (loaded !== undefined) {
    return loaded;
  }
  const loading = loadDetectionModel(modelPath);
  loadedDetectors.set(modelPath, loading);
  loading.catch(() => loadedDetectors.delete(modelPath));
  return loading;
};
