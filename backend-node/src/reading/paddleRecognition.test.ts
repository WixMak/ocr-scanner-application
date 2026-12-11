import { ERROR_CODES, PaddleModelUnavailableError } from '../shared/errors.js';
import { createRaster, type Raster } from '../shared/raster.js';
import { WRITING_MARGIN_PX } from '../fields/writingBox.js';
import type { DetectedWritingLines, WritingLineFinder } from './paddleDetection.js';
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
      writingLines: { source: 'none', cropWidth: 96, cropHeight: 48, textRegions: [], lines: [] },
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

  describe('a field ruled for two lines', () => {
    const BANDS = [
      { top: 0, bottom: 50 },
      { top: 50, bottom: 100 },
    ];
    const FIRST_LINE_ROWS = { top: 15, bottom: 40 };
    const SECOND_LINE_ROWS = { top: 65, bottom: 90 };
    const FIRST_LINE_WIDTH = 300;
    const SECOND_LINE_WIDTH = 150;

    const writeLine = (crop: Raster, rows: { top: number; bottom: number }, width: number) => {
      for (let row = rows.top; row < rows.bottom; row += 1) {
        crop.data.fill(BLACK, row * crop.width * 3, (row * crop.width + width) * 3);
      }
    };

    const twoLineCrop = ({ isSecondLineWritten = true } = {}): Raster => {
      const crop = createRaster(600, 100, 3, WHITE);
      writeLine(crop, FIRST_LINE_ROWS, FIRST_LINE_WIDTH);
      if (isSecondLineWritten) {
        writeLine(crop, SECOND_LINE_ROWS, SECOND_LINE_WIDTH);
      }
      return crop;
    };

    /** A recognizer reading each line in turn as the next of the given step probabilities. */
    const lineByLineReading = (
      lines: ClassProbabilities[],
      findWritingLines?: WritingLineFinder,
    ) => {
      const inputs: ModelInput[] = [];
      const engine = createPaddleRecognitionEngine({
        ...MODEL_PATHS,
        loadRecognizer: async () => ({
          characters: CHARACTERS,
          model: {
            classify: async (input) => {
              inputs.push(input);
              return lines[inputs.length - 1] ?? stepsOf([]);
            },
          },
        }),
        findWritingLines,
      });
      return { engine, inputs };
    };

    const TEXT_REGIONS = [
      { top: 12, bottom: 43, left: 0, right: 304 },
      { top: 62, bottom: 93, left: 0, right: 154 },
    ];
    const DETECTED_TWO_LINES: DetectedWritingLines = { textRegions: TEXT_REGIONS, lines: BANDS };
    const NOTHING_DETECTED: DetectedWritingLines = { textRegions: [], lines: [] };
    const TWO_LINE_CROP_SIZE = { cropWidth: 600, cropHeight: 100 };

    const widthAtModelHeight = (writingWidth: number, rows: { top: number; bottom: number }) =>
      Math.ceil(
        (MODEL_INPUT_HEIGHT_PX * (writingWidth + WRITING_MARGIN_PX)) /
          (rows.bottom - rows.top + 2 * WRITING_MARGIN_PX),
      );

    it('reads each line on its own and joins them with a space', async () => {
      const { engine, inputs } = lineByLineReading([stepsOf([[2, 0.9]]), stepsOf([[3, 0.8]])]);

      const reading = await engine.read(twoLineCrop(), { writingLineBands: BANDS });

      expect(reading).toMatchObject({ text: '2 4', confidence: expect.closeTo(0.8, 5) });
      expect(inputs.map(({ width }) => width)).toEqual([
        widthAtModelHeight(FIRST_LINE_WIDTH, FIRST_LINE_ROWS),
        Math.max(widthAtModelHeight(SECOND_LINE_WIDTH, SECOND_LINE_ROWS), MIN_MODEL_INPUT_WIDTH_PX),
      ]);
    });

    it('reads only the line written in when the other is empty', async () => {
      const { engine, inputs } = lineByLineReading([stepsOf([[2, 0.9]])]);

      const reading = await engine.read(twoLineCrop({ isSecondLineWritten: false }), {
        writingLineBands: BANDS,
      });

      expect(reading).toMatchObject({ text: '2', confidence: expect.closeTo(0.9, 5) });
      expect(inputs).toHaveLength(1);
    });

    it('keeps the other line but gives no confidence when a written line reads as nothing', async () => {
      const { engine } = lineByLineReading([stepsOf([[2, 0.9]]), stepsOf([[0, 0.99]])]);

      const reading = await engine.read(twoLineCrop(), { writingLineBands: BANDS });

      expect(reading).toMatchObject({ text: '2', confidence: 0 });
    });

    it('reads nothing, with no confidence, when neither line reads as anything', async () => {
      const { engine } = lineByLineReading([stepsOf([[0, 0.99]]), stepsOf([[0, 0.99]])]);

      const reading = await engine.read(twoLineCrop(), { writingLineBands: BANDS });

      expect(reading).toMatchObject({ text: '', confidence: 0 });
    });

    it('reads the lines the detection model finds instead of the ruled ones', async () => {
      const { engine, inputs } = lineByLineReading(
        [stepsOf([[2, 0.9]]), stepsOf([[3, 0.8]])],
        async () => DETECTED_TWO_LINES,
      );

      const reading = await engine.read(twoLineCrop(), {
        writingLineBands: [{ top: 0, bottom: 100 }],
      });

      expect(reading.text).toBe('2 4');
      expect(inputs).toHaveLength(2);
      expect(reading.writingLines).toEqual({
        source: 'detection',
        ...TWO_LINE_CROP_SIZE,
        textRegions: TEXT_REGIONS,
        lines: BANDS,
      });
    });

    it('falls back to the ruled lines when the detection model finds none', async () => {
      const { engine, inputs } = lineByLineReading(
        [stepsOf([[2, 0.9]]), stepsOf([[3, 0.8]])],
        async () => NOTHING_DETECTED,
      );

      const reading = await engine.read(twoLineCrop(), { writingLineBands: BANDS });

      expect(reading.text).toBe('2 4');
      expect(inputs).toHaveLength(2);
      expect(reading.writingLines).toEqual({
        source: 'ruledLines',
        ...TWO_LINE_CROP_SIZE,
        textRegions: [],
        lines: BANDS,
      });
    });

    it('reads the whole crop and says no lines were found without either kind of line', async () => {
      const { engine, inputs } = lineByLineReading([stepsOf([[2, 0.9]])], async () => NOTHING_DETECTED);

      const reading = await engine.read(twoLineCrop());

      expect(inputs).toHaveLength(1);
      expect(reading.writingLines).toEqual({
        source: 'none',
        ...TWO_LINE_CROP_SIZE,
        textRegions: [],
        lines: [],
      });
    });

    it('reads the whole crop as one line when the detection model finds one', async () => {
      const { engine, inputs } = lineByLineReading([stepsOf([[2, 0.9]])], async () => ({
        textRegions: [{ top: 12, bottom: 93, left: 0, right: 304 }],
        lines: [{ top: 0, bottom: 100 }],
      }));

      await engine.read(twoLineCrop(), { writingLineBands: BANDS });

      expect(inputs).toHaveLength(1);
    });
  });

  it('reads nothing from an empty crop without running the model', async () => {
    const { engine, inputs } = recognizerReading(stepsOf([[2, 0.9]]));

    const reading = await engine.read(createRaster(0, 0, 3));

    expect(reading).toMatchObject({ text: '', confidence: 0 });
    expect(reading).not.toHaveProperty('writingLines');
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
