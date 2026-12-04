import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BOX_CLASSIFIER_INPUT_HEIGHT,
  BOX_CLASSIFIER_INPUT_WIDTH,
} from '../imaging/boxClassifierInput.js';
import {
  boxClassifierMetadataSchema,
  type BoxClassifierModel,
  type HeadScores,
} from './boxClassifier.js';

const MODEL_FILE_NAME = 'box-classifier.onnx';
const METADATA_FILE_NAME = 'box-classifier.json';
const INPUT_NAME = 'image';
const HEAD_NAMES = ['state', 'script', 'tick'] as const;
const BATCH_SIZE = 1;
const GREY_CHANNEL_COUNT = 1;
// Several fields are classified at once, so each run keeps to one thread, as box-classifier does.
const THREADS_PER_RUN = 1;

const loadedModels = new Map<string, Promise<BoxClassifierModel>>();

const readHeadScores = (outputs: Record<string, { data: unknown }>, modelPath: string): HeadScores => {
  const readHead = (headName: (typeof HEAD_NAMES)[number]): Float32Array => {
    const scores = outputs[headName]?.data;
    if (!(scores instanceof Float32Array)) {
      throw new Error(`The model '${modelPath}' gave no '${headName}' scores.`);
    }
    return scores;
  };
  return { state: readHead('state'), script: readHead('script'), tick: readHead('tick') };
};

const loadModel = async (modelDir: string): Promise<BoxClassifierModel> => {
  const metadataText = await readFile(join(modelDir, METADATA_FILE_NAME), 'utf-8');
  const metadata = boxClassifierMetadataSchema.parse(JSON.parse(metadataText));
  // Imported on first use, so the native runtime only loads when a scan is read.
  const { InferenceSession, Tensor } = await import('onnxruntime-node');
  const modelPath = join(modelDir, MODEL_FILE_NAME);
  const session = await InferenceSession.create(modelPath, { intraOpNumThreads: THREADS_PER_RUN });
  const dims = [BATCH_SIZE, GREY_CHANNEL_COUNT, BOX_CLASSIFIER_INPUT_HEIGHT, BOX_CLASSIFIER_INPUT_WIDTH];

  const scoreHeads = async (input: Float32Array): Promise<HeadScores> =>
    readHeadScores(await session.run({ [INPUT_NAME]: new Tensor('float32', input, dims) }), modelPath);

  return { metadata, scoreHeads };
};

/**
 * Loads each model folder once and shares it. A failed load is forgotten, so fixing the files
 * and scanning again works without a restart.
 */
export const loadBoxClassifierModel = (modelDir: string): Promise<BoxClassifierModel> => {
  const loaded = loadedModels.get(modelDir);
  if (loaded !== undefined) {
    return loaded;
  }
  const loading = loadModel(modelDir);
  loadedModels.set(modelDir, loading);
  loading.catch(() => loadedModels.delete(modelDir));
  return loading;
};
