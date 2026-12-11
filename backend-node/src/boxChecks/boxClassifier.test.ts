import { BoxClassifierUnavailableError } from '../shared/errors.js';
import { createRaster } from '../shared/raster.js';
import {
  boxClassifierMetadataSchema,
  createBoxClassifier,
  toHeadResult,
  type BoxClassifierMetadata,
  type BoxClassifierModel,
  type HeadScores,
} from './boxClassifier.js';

const PAGE = createRaster(400, 300, 3, 255);
const BOX = { x: 100, y: 150, width: 200, height: 40 };

const METADATA: BoxClassifierMetadata = boxClassifierMetadataSchema.parse({
  heads: {
    state: { classes: ['empty', 'normal', 'struck', 'slash'], temperature: 1 },
    script: { classes: ['digits', 'english', 'chinese', 'mixed'], temperature: 1 },
    tick: { classes: ['empty', 'ticked', 'cancelled'], temperature: 1 },
  },
});

const SCORES: HeadScores = {
  state: new Float32Array([0, 5, 0, 0]),
  script: new Float32Array([4, 0, 0, 0]),
  tick: new Float32Array([0, 0, 3]),
};

const createModel = (): BoxClassifierModel & { inputs: Float32Array[] } => {
  const inputs: Float32Array[] = [];
  return {
    inputs,
    metadata: METADATA,
    scoreHeads: async (input) => {
      inputs.push(input);
      return SCORES;
    },
  };
};

describe('toHeadResult', () => {
  it('picks the likeliest class with its probability', () => {
    const result = toHeadResult(['a', 'b'], new Float32Array([0, Math.log(3)]), 1);

    expect(result.label).toBe('b');
    expect(result.confidence).toBeCloseTo(0.75);
  });

  it('makes the model surer with a temperature below one', () => {
    const scores = new Float32Array([0, Math.log(3)]);

    expect(toHeadResult(['a', 'b'], scores, 0.5).confidence).toBeCloseTo(0.9);
  });

  it('rejects scores that do not match the classes', () => {
    expect(() => toHeadResult(['a'], new Float32Array([0, 1]), 1)).toThrow(RangeError);
  });
});

describe('boxClassifierMetadataSchema', () => {
  it('rejects a head that names a class twice', () => {
    expect(() =>
      boxClassifierMetadataSchema.parse({
        heads: { ...METADATA.heads, tick: { classes: ['empty', 'empty', 'ticked'] } },
      }),
    ).toThrow();
  });
});

describe('createBoxClassifier', () => {
  it('says what is written in a box and in which script', async () => {
    const model = createModel();
    const classifier = createBoxClassifier({ modelDir: '/models', loadModel: async () => model });

    const check = await classifier.checkWrittenBox(PAGE, BOX);

    expect(check).toMatchObject({
      kind: 'written',
      state: { label: 'normal', confidence: expect.any(Number) },
      script: { label: 'digits', confidence: expect.any(Number) },
    });
    expect(check.state.confidence).toBeGreaterThan(0.9);
    expect(model.inputs[0]).toHaveLength(64 * 512);
  });

  it('says whether a tick box is ticked', async () => {
    const classifier = createBoxClassifier({ modelDir: '/models', loadModel: async () => createModel() });

    expect(await classifier.checkTickBox(PAGE, BOX)).toMatchObject({ label: 'cancelled' });
  });

  it('reports a model that cannot be loaded as unavailable', async () => {
    const classifier = createBoxClassifier({
      modelDir: '/missing',
      loadModel: async () => {
        throw new Error('no such file');
      },
    });

    await expect(classifier.checkWrittenBox(PAGE, BOX)).rejects.toBeInstanceOf(
      BoxClassifierUnavailableError,
    );
  });
});
