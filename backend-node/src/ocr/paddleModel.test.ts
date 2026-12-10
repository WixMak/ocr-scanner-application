import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { createTempDataDir } from '../test/testApp.js';
import { MIN_MODEL_INPUT_WIDTH_PX, MODEL_INPUT_HEIGHT_PX } from './paddleRecognition.js';

const CLASS_COUNT = 5;
const STEP_COUNT = 2;

type FakeTensor = { type: string; data: Float32Array; dims: readonly number[] };
type SessionOptions = {
  inputNames?: string[];
  output?: { data: unknown; dims: number[] };
  hasNoOutput?: boolean;
};

const createdSessions: string[] = [];
const sentTensors: FakeTensor[] = [];
let sessionOptions: SessionOptions = {};
let shouldFailToCreate = false;

const createSession = async (modelPath: string) => {
  if (shouldFailToCreate) {
    throw new Error('Load model failed');
  }
  createdSessions.push(modelPath);
  const output = sessionOptions.output ?? {
    data: new Float32Array(STEP_COUNT * CLASS_COUNT),
    dims: [1, STEP_COUNT, CLASS_COUNT],
  };
  return {
    inputNames: sessionOptions.inputNames ?? ['x'],
    outputNames: ['fetch_name_0'],
    run: async (feeds: Record<string, FakeTensor>) => {
      sentTensors.push(...Object.values(feeds));
      return sessionOptions.hasNoOutput ? {} : { fetch_name_0: output };
    },
  };
};

jest.unstable_mockModule('onnxruntime-node', () => ({
  InferenceSession: { create: createSession },
  Tensor: class {
    constructor(
      readonly type: string,
      readonly data: Float32Array,
      readonly dims: readonly number[],
    ) {}
  },
}));

const { loadPaddleDetector, loadPaddleRecognizer } = await import('./paddleModel.js');

let tempDir: { dataDir: string; cleanUp: () => void };
let modelNumber = 0;

const writeModelFiles = (dictionary = '0\n2\n4\n') => {
  modelNumber += 1;
  const dictionaryPath = join(tempDir.dataDir, `dict-${modelNumber}.txt`);
  writeFileSync(dictionaryPath, dictionary, 'utf-8');
  return { modelPath: join(tempDir.dataDir, `rec-${modelNumber}.onnx`), dictionaryPath };
};

beforeEach(() => {
  tempDir = createTempDataDir();
  createdSessions.length = 0;
  sentTensors.length = 0;
  sessionOptions = {};
  shouldFailToCreate = false;
});

afterEach(() => tempDir.cleanUp());

describe('loadPaddleRecognizer', () => {
  it('loads the model, matches the dictionary to its classes, and classifies a crop', async () => {
    const paths = writeModelFiles();

    const { model, characters } = await loadPaddleRecognizer(paths);
    const probabilities = await model.classify({ pixels: new Float32Array(3 * 48 * 400), width: 400 });

    expect(characters).toEqual(['', '0', '2', '4', ' ']);
    expect(probabilities).toMatchObject({ stepCount: STEP_COUNT, classCount: CLASS_COUNT });
    expect(sentTensors.map((tensor) => tensor.dims)).toEqual([
      [1, 3, MODEL_INPUT_HEIGHT_PX, MIN_MODEL_INPUT_WIDTH_PX],
      [1, 3, MODEL_INPUT_HEIGHT_PX, 400],
    ]);
    expect(sentTensors.every((tensor) => tensor.type === 'float32')).toBe(true);
  });

  it('loads each model once, however many readers ask for it', async () => {
    const paths = writeModelFiles();

    const [first, second] = await Promise.all([loadPaddleRecognizer(paths), loadPaddleRecognizer(paths)]);

    expect(first).toBe(second);
    expect(createdSessions).toEqual([paths.modelPath]);
  });

  it('tries again after a failed load, so fixed files work without a restart', async () => {
    const paths = writeModelFiles();
    shouldFailToCreate = true;

    await expect(loadPaddleRecognizer(paths)).rejects.toThrow('Load model failed');
    shouldFailToCreate = false;

    await expect(loadPaddleRecognizer(paths)).resolves.toMatchObject({ characters: expect.any(Array) });
  });

  it('refuses a dictionary that does not match the model', async () => {
    await expect(loadPaddleRecognizer(writeModelFiles('0\n'))).rejects.toThrow('the model has 5');
  });

  it('refuses a model without an input', async () => {
    sessionOptions = { inputNames: [] };

    await expect(loadPaddleRecognizer(writeModelFiles())).rejects.toThrow('has no input or output');
  });

  it.each([
    ['not character probabilities', { output: { data: new Int32Array(4), dims: [1, 2, 2] } }],
    ['missing', { hasNoOutput: true }],
  ])('refuses a model whose output is %s', async (_, options: SessionOptions) => {
    sessionOptions = options;

    await expect(loadPaddleRecognizer(writeModelFiles())).rejects.toThrow(
      'did not give character probabilities',
    );
  });
});

describe('loadPaddleDetector', () => {
  const DETECTION_INPUT = { pixels: new Float32Array(3 * 64 * 96), height: 64, width: 96 };
  const detectionOutput = { data: new Float32Array(64 * 96), dims: [1, 1, 64, 96] };

  it('loads the model and finds text in a crop', async () => {
    sessionOptions = { output: detectionOutput };

    const model = await loadPaddleDetector(join(tempDir.dataDir, 'det-1.onnx'));
    const probabilities = await model.findText(DETECTION_INPUT);

    expect(probabilities).toMatchObject({ height: 64, width: 96 });
    expect(probabilities.values).toHaveLength(64 * 96);
    expect(sentTensors.map((tensor) => [tensor.type, tensor.dims])).toEqual([['float32', [1, 3, 64, 96]]]);
  });

  it('loads each model once and tries again after a failed load', async () => {
    const modelPath = join(tempDir.dataDir, 'det-2.onnx');
    shouldFailToCreate = true;
    await expect(loadPaddleDetector(modelPath)).rejects.toThrow('Load model failed');
    shouldFailToCreate = false;

    const [first, second] = await Promise.all([loadPaddleDetector(modelPath), loadPaddleDetector(modelPath)]);

    expect(first).toBe(second);
    expect(createdSessions).toEqual([modelPath]);
  });

  it('refuses a model without an input', async () => {
    sessionOptions = { inputNames: [] };

    await expect(loadPaddleDetector(join(tempDir.dataDir, 'det-3.onnx'))).rejects.toThrow(
      'has no input or output',
    );
  });

  it.each([
    ['not text probabilities', { output: { data: new Int32Array(4), dims: [1, 1, 2, 2] } }],
    ['missing', { hasNoOutput: true }],
  ])('refuses a model whose output is %s', async (_, options: SessionOptions) => {
    sessionOptions = options;
    const model = await loadPaddleDetector(join(tempDir.dataDir, `det-${String(options.hasNoOutput)}.onnx`));

    await expect(model.findText(DETECTION_INPUT)).rejects.toThrow('did not give text probabilities');
  });
});
