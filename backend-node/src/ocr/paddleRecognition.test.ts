import { ERROR_CODES, PaddleModelUnavailableError } from '../errors.js';
import { createRaster } from '../imaging/raster.js';
import { WRITING_MARGIN_PX } from '../imaging/writingBox.js';
import {
  MIN_MODEL_INPUT_WIDTH_PX,
  MODEL_INPUT_HEIGHT_PX,
  PADDLE_ENGINE_NAME,
  PaddleDictionaryMismatchError,
  createPaddleRecognitionEngine,
  decodeCharacters,
  toModelCharacters,
  toModelInput,
  type ClassProbabilities,
  type ModelInput,
  type PaddleRecognizer,
} from './paddleRecognition.js';

const BLACK = 0;
const WHITE = 255;
const CHARACTERS = ['', '0', '2', '4', ' '];
const MODEL_PATHS = { modelPath: '/models/rec.onnx', dictionaryPath: '/models/dict.txt' };

/** One row per step, the given class at the given probability and the rest shared out. */
const stepsOf = (steps: [classIndex: number, probability: number][]): ClassProbabilities => {
  const classCount = CHARACTERS.length;
  const values = new Float32Array(steps.length * classCount);
  steps.forEach(([classIndex, probability], step) => {
    for (let otherClass = 0; otherClass < classCount; otherClass += 1) {
      values[step * classCount + otherClass] = (1 - probability) / (classCount - 1);
    }
    values[step * classCount + classIndex] = probability;
  });
  return { values, stepCount: steps.length, classCount };
};

const CHARACTERS_WITH_LETTER = ['', '0', '2', 'L', ' '];
const DIGITS_ONLY = new Set('0123456789 ');

/** One row per step, each giving every class's probability in CHARACTERS_WITH_LETTER order. */
const probabilitiesOf = (steps: number[][]): ClassProbabilities => ({
  values: Float32Array.from(steps.flat()),
  stepCount: steps.length,
  classCount: CHARACTERS_WITH_LETTER.length,
});

const pixelAt = ({ pixels, width }: ModelInput, channel: number, row: number, column: number) =>
  pixels[channel * MODEL_INPUT_HEIGHT_PX * width + row * width + column];

describe('toModelCharacters', () => {
  it('puts the blank class first and adds a space class when the model has one more', () => {
    expect(toModelCharacters('0\n2\n4\n', 5)).toEqual(['', '0', '2', '4', ' ']);
  });

  it('leaves out the space when the model has no class for it', () => {
    expect(toModelCharacters('0\r\n2\r\n4', 4)).toEqual(['', '0', '2', '4']);
  });

  it('skips empty lines, such as one standing for the blank at the top of the file', () => {
    expect(toModelCharacters('\n0\n2\n4\n', 5)).toEqual(['', '0', '2', '4', ' ']);
  });

  it('refuses a dictionary that does not match the model', () => {
    expect(() => toModelCharacters('0\n2\n', 18710)).toThrow(PaddleDictionaryMismatchError);
    expect(() => toModelCharacters('0\n2\n', 18710)).toThrow(
      'gives 3 classes but the model has 18710',
    );
  });
});

describe('toModelInput', () => {
  it('scales the crop to the model height and pads a short line to the minimum width', () => {
    const input = toModelInput(createRaster(40, 20, 3, WHITE));

    expect(input.width).toBe(MIN_MODEL_INPUT_WIDTH_PX);
    expect(input.pixels).toHaveLength(3 * MODEL_INPUT_HEIGHT_PX * MIN_MODEL_INPUT_WIDTH_PX);
    expect(pixelAt(input, 0, 0, 0)).toBe(1);
    expect(pixelAt(input, 2, MODEL_INPUT_HEIGHT_PX - 1, 95)).toBe(1);
    expect(pixelAt(input, 0, 0, 96)).toBe(0);
  });

  it('keeps a long line its full width', () => {
    const input = toModelInput(createRaster(1000, 60, 3, BLACK));

    expect(input.width).toBe(800);
    expect(pixelAt(input, 1, 10, 799)).toBe(-1);
  });

  it('keeps the colour channels apart, in the crop’s BGR order', () => {
    const crop = createRaster(48, 48, 3);
    crop.data.forEach((_, index) => {
      crop.data[index] = index % 3 === 0 ? WHITE : BLACK;
    });

    const input = toModelInput(crop);

    expect(pixelAt(input, 0, 5, 5)).toBe(1);
    expect(pixelAt(input, 1, 5, 5)).toBe(-1);
    expect(pixelAt(input, 2, 5, 5)).toBe(-1);
  });

  it('reads a greyscale crop as colour', () => {
    const input = toModelInput(createRaster(96, 48, 1, WHITE));

    expect([0, 1, 2].map((channel) => pixelAt(input, channel, 0, 0))).toEqual([1, 1, 1]);
  });
});

describe('decodeCharacters', () => {
  it('merges repeated steps and drops blanks, keeping letters a blank separates', () => {
    const decoded = decodeCharacters(
      stepsOf([
        [1, 0.9],
        [1, 0.95],
        [0, 0.99],
        [1, 0.97],
        [2, 0.6],
        [3, 0.8],
      ]),
      CHARACTERS,
    );

    expect(decoded).toEqual({ text: '0024', confidence: expect.closeTo(0.6, 5) });
  });

  it('trims spaces at the ends', () => {
    const decoded = decodeCharacters(
      stepsOf([
        [4, 0.9],
        [2, 0.9],
        [0, 0.9],
        [4, 0.9],
      ]),
      CHARACTERS,
    );

    expect(decoded.text).toBe('2');
  });

  it('skips a class the dictionary has no character for', () => {
    const decoded = decodeCharacters(
      stepsOf([
        [2, 0.9],
        [4, 0.9],
      ]),
      ['', '0', '2'],
    );

    expect(decoded.text).toBe('2');
  });

  it('reads nothing, with no confidence, when every step is blank', () => {
    expect(
      decodeCharacters(
        stepsOf([
          [0, 0.99],
          [0, 0.99],
        ]),
        CHARACTERS,
      ),
    ).toEqual({
      text: '',
      confidence: 0,
    });
  });

  it('picks the likeliest allowed character, keeping the model’s probability as the confidence', () => {
    const decoded = decodeCharacters(
      probabilitiesOf([[0.05, 0.1, 0.25, 0.6, 0]]),
      CHARACTERS_WITH_LETTER,
      { allowedCharacters: DIGITS_ONLY },
    );

    expect(decoded).toEqual({ text: '2', confidence: expect.closeTo(0.25, 5) });
  });

  it('drops a character that is not allowed when the blank is likelier than any that are', () => {
    const decoded = decodeCharacters(
      probabilitiesOf([
        [0.05, 0.9, 0.05, 0, 0],
        [0.3, 0.05, 0.05, 0.6, 0],
        [0.05, 0.05, 0.9, 0, 0],
      ]),
      CHARACTERS_WITH_LETTER,
      { allowedCharacters: DIGITS_ONLY },
    );

    expect(decoded).toEqual({ text: '02', confidence: expect.closeTo(0.9, 5) });
  });

  it('reads any character when none are named as allowed', () => {
    const decoded = decodeCharacters(
      probabilitiesOf([[0.05, 0.1, 0.25, 0.6, 0]]),
      CHARACTERS_WITH_LETTER,
    );

    expect(decoded.text).toBe('L');
  });
});

describe('createPaddleRecognitionEngine', () => {
  const recognizerReading = (probabilities: ClassProbabilities) => {
    const inputs: ModelInput[] = [];
    const recognizer: PaddleRecognizer = {
      characters: CHARACTERS,
      model: {
        classify: async (input) => {
          inputs.push(input);
          return probabilities;
        },
      },
    };
    const requestedPaths: unknown[] = [];
    const engine = createPaddleRecognitionEngine({
      ...MODEL_PATHS,
      loadRecognizer: async (paths) => {
        requestedPaths.push(paths);
        return recognizer;
      },
    });
    return { engine, inputs, requestedPaths };
  };

  it('reads a crop with the model and its dictionary, naming the model file', async () => {
    const { engine, inputs, requestedPaths } = recognizerReading(
      stepsOf([
        [2, 0.9],
        [3, 0.95],
      ]),
    );

    const reading = await engine.read(createRaster(96, 48, 3, WHITE));

    expect(engine.name).toBe(PADDLE_ENGINE_NAME);
    expect(reading).toEqual({
      engine: PADDLE_ENGINE_NAME,
      model: 'rec',
      text: '24',
      confidence: expect.closeTo(0.9, 5),
      durationMs: expect.any(Number),
    });
    expect(inputs[0]?.width).toBe(MIN_MODEL_INPUT_WIDTH_PX);
    expect(requestedPaths).toEqual([MODEL_PATHS]);
  });

  it('reads only the allowed characters it is given', async () => {
    const { engine } = recognizerReading(
      stepsOf([
        [2, 0.9],
        [3, 0.95],
      ]),
    );

    const reading = await engine.read(createRaster(96, 48, 3, WHITE), {
      allowedCharacters: new Set('2'),
    });

    expect(reading.text).toBe('2');
  });

  it('reads only the writing of a tall field box, scaled to the model height', async () => {
    const { engine, inputs } = recognizerReading(stepsOf([[2, 0.9]]));
    const tallBox = createRaster(1200, 300, 3, WHITE);
    const writingRows = { top: 240, bottom: 276 };
    const writingWidth = 600;
    for (let row = writingRows.top; row < writingRows.bottom; row += 1) {
      tallBox.data.fill(BLACK, row * tallBox.width * 3, (row * tallBox.width + writingWidth) * 3);
    }

    await engine.read(tallBox);

    const trimmedHeight = writingRows.bottom - writingRows.top + 2 * WRITING_MARGIN_PX;
    const trimmedWidth = writingWidth + WRITING_MARGIN_PX;
    expect(inputs[0]?.width).toBe(
      Math.ceil((MODEL_INPUT_HEIGHT_PX * trimmedWidth) / trimmedHeight),
    );
  });

  it('reads nothing from an empty crop without running the model', async () => {
    const { engine, inputs } = recognizerReading(stepsOf([[2, 0.9]]));

    const reading = await engine.read(createRaster(0, 0, 3));

    expect(reading).toMatchObject({ text: '', confidence: 0 });
    expect(inputs).toEqual([]);
  });

  it('reports a model that will not load as unavailable', async () => {
    const engine = createPaddleRecognitionEngine({
      ...MODEL_PATHS,
      loadRecognizer: async () => {
        throw new Error('ENOENT');
      },
    });

    const reading = engine.read(createRaster(96, 48, 3, WHITE));

    await expect(reading).rejects.toThrow(PaddleModelUnavailableError);
    await expect(reading).rejects.toMatchObject({
      code: ERROR_CODES.ocrEngineUnavailable,
      message: expect.stringContaining('/models/rec.onnx'),
    });
  });
});
