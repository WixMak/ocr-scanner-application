import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { createTempDataDir } from '../test/testApp.js';

type FakeTensor = { type: string; data: Float32Array; dims: readonly number[] };

const createdSessions: string[] = [];
const sentTensors: FakeTensor[] = [];
let outputs: Record<string, { data: unknown }> = {};

const createSession = async (modelPath: string) => {
  createdSessions.push(modelPath);
  return {
    run: async (feeds: Record<string, FakeTensor>) => {
      sentTensors.push(...Object.values(feeds));
      return outputs;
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

const { loadBoxClassifierModel } = await import('./boxClassifierModel.js');

const INPUT = new Float32Array(64 * 512);

const METADATA = {
  heads: {
    state: { classes: ['empty', 'normal', 'struck', 'slash'], temperature: 0.62 },
    script: { classes: ['digits', 'english', 'chinese', 'mixed'], temperature: 0.93 },
    tick: { classes: ['empty', 'ticked', 'cancelled'], temperature: 0.12 },
  },
};

const ALL_HEADS = {
  state: { data: new Float32Array([0, 1, 0, 0]) },
  script: { data: new Float32Array([1, 0, 0, 0]) },
  tick: { data: new Float32Array([0, 1, 0]) },
};

let tempDir: { dataDir: string; cleanUp: () => void };

/** A model folder of its own per test, since loaded folders are shared for the whole run. */
const createModelFolder = (name: string, { hasMetadata = true } = {}): string => {
  const folder = join(tempDir.dataDir, name);
  mkdirSync(folder);
  if (hasMetadata) {
    writeMetadata(folder);
  }
  return folder;
};

const writeMetadata = (folder: string): void => {
  writeFileSync(join(folder, 'box-classifier.json'), JSON.stringify(METADATA), 'utf-8');
};

beforeEach(() => {
  tempDir = createTempDataDir();
  createdSessions.length = 0;
  sentTensors.length = 0;
  outputs = ALL_HEADS;
});

afterEach(() => tempDir.cleanUp());

describe('loadBoxClassifierModel', () => {
  it('loads the classes and the model, and scores a box with every head', async () => {
    const folder = createModelFolder('model');

    const { metadata, scoreHeads } = await loadBoxClassifierModel(folder);
    const scores = await scoreHeads(INPUT);

    expect(metadata.heads.state.temperature).toBe(0.62);
    expect(scores.tick).toEqual(ALL_HEADS.tick.data);
    expect(createdSessions).toEqual([join(folder, 'box-classifier.onnx')]);
    expect(sentTensors[0]?.dims).toEqual([1, 1, 64, 512]);
  });

  it('loads a model folder once and shares it', async () => {
    const folder = createModelFolder('shared');

    const [first, second] = await Promise.all([
      loadBoxClassifierModel(folder),
      loadBoxClassifierModel(folder),
    ]);

    expect(first).toBe(second);
    expect(createdSessions).toHaveLength(1);
  });

  it('rejects a model that leaves out a head', async () => {
    const folder = createModelFolder('no-tick-head');
    outputs = { state: ALL_HEADS.state, script: ALL_HEADS.script };

    const { scoreHeads } = await loadBoxClassifierModel(folder);

    await expect(scoreHeads(INPUT)).rejects.toThrow("no 'tick' scores");
  });

  it('forgets a failed load, so fixing the files works without a restart', async () => {
    const folder = createModelFolder('fixed-later', { hasMetadata: false });

    await expect(loadBoxClassifierModel(folder)).rejects.toThrow();
    writeMetadata(folder);

    await expect(loadBoxClassifierModel(folder)).resolves.toMatchObject({
      metadata: { heads: { tick: { classes: ['empty', 'ticked', 'cancelled'] } } },
    });
  });
});
