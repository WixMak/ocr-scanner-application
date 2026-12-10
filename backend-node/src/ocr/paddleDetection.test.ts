import { createRaster, type Raster } from '../imaging/raster.js';
import {
  createWritingLineFinder,
  findTextRegions,
  findWritingLines,
  NO_WRITING_LINES_FOUND,
  toDetectionInput,
  type DetectionModel,
  type TextProbabilityMap,
} from './paddleDetection.js';

// The same cases and numbers as paddle_training's detection tests, so the app finds the same lines.
const WHITE = 255;
const BLACK = 0;
const CHANNEL_NORMALISATION = [
  { mean: 0.485, spread: 0.229 },
  { mean: 0.456, spread: 0.224 },
  { mean: 0.406, spread: 0.225 },
];
const UNCLIP_RATIO = 1.5;

type Area = { top: number; bottom: number; left: number; right: number };

const paint = (raster: Raster, { top, bottom, left, right }: Area, value: number): void => {
  for (let row = top; row < bottom; row += 1) {
    const rowStart = (row * raster.width + left) * raster.channels;
    raster.data.fill(value, rowStart, rowStart + (right - left) * raster.channels);
  }
};

const cropWithWriting = (areas: readonly Area[], channels: 1 | 3 = 3): Raster => {
  const crop = createRaster(600, 130, channels, WHITE);
  areas.forEach((area) => paint(crop, area, BLACK));
  return crop;
};

const probabilityMap = (height: number, width: number, areas: [Area, number][]) => {
  const values = new Float32Array(height * width);
  areas.forEach(([{ top, bottom, left, right }, probability]) => {
    for (let row = top; row < bottom; row += 1) {
      values.fill(probability, row * width + left, row * width + right);
    }
  });
  return { values, height, width };
};

/** Stands in for the detection model: every dark input pixel is text, everything else is not. */
const darkPixelDetector: DetectionModel = {
  findText: async ({ pixels, height, width }): Promise<TextProbabilityMap> => ({
    values: Float32Array.from(pixels.subarray(0, height * width), (value) => (value < 0 ? 1 : 0)),
    height,
    width,
  }),
};

const TWO_LINES: Area[] = [
  { top: 20, bottom: 50, left: 40, right: 300 },
  { top: 75, bottom: 105, left: 60, right: 200 },
];

describe('toDetectionInput', () => {
  it('takes the crop at its own size rounded to multiples of 32, normalised per channel', () => {
    const input = toDetectionInput(createRaster(1130, 130, 3, WHITE));

    expect(input).toMatchObject({ height: 128, width: 1120 });
    expect(input.pixels).toHaveLength(3 * 128 * 1120);
    const planeSize = 128 * 1120;
    CHANNEL_NORMALISATION.forEach(({ mean, spread }, channel) => {
      expect(input.pixels[channel * planeSize]).toBeCloseTo((1 - mean) / spread, 5);
    });
  });

  it('rounds halves up and never goes below 32', () => {
    expect(toDetectionInput(createRaster(48, 80, 1, WHITE))).toMatchObject({
      height: 96,
      width: 64,
    });
    expect(toDetectionInput(createRaster(10, 10, 1, WHITE))).toMatchObject({
      height: 32,
      width: 32,
    });
  });
});

describe('findTextRegions', () => {
  it('keeps confident regions, grown back and scaled to the crop', () => {
    const map = probabilityMap(64, 320, [
      [{ top: 10, bottom: 20, left: 20, right: 120 }, 0.9],
      [{ top: 40, bottom: 50, left: 200, right: 300 }, 0.4],
      [{ top: 40, bottom: 42, left: 20, right: 60 }, 0.9],
    ]);

    const regions = findTextRegions(map, { height: 128, width: 640 });

    const distance = (100 * 10 * UNCLIP_RATIO) / (2 * (100 + 10));
    expect(regions).toEqual([
      {
        top: Math.round((10 - distance) * 2),
        bottom: Math.round((20 + distance) * 2),
        left: Math.round((20 - distance) * 2),
        right: Math.round((120 + distance) * 2),
      },
    ]);
  });

  it('keeps grown regions inside the crop', () => {
    const map = probabilityMap(32, 32, [[{ top: 0, bottom: 32, left: 0, right: 32 }, 0.9]]);

    expect(findTextRegions(map, { height: 32, width: 32 })).toEqual([
      { top: 0, bottom: 32, left: 0, right: 32 },
    ]);
  });
});

describe('findWritingLines', () => {
  it('finds each line of writing in a crop, top to bottom', async () => {
    const {
      lines: [firstLine, secondLine],
    } = await findWritingLines(darkPixelDetector, cropWithWriting(TWO_LINES));

    expect(firstLine?.top).toBeLessThanOrEqual(20);
    expect(firstLine?.bottom).toBeGreaterThanOrEqual(50);
    expect(secondLine?.top).toBeLessThanOrEqual(75);
    expect(secondLine?.bottom).toBeGreaterThanOrEqual(105);
    expect(firstLine?.bottom).toBeLessThanOrEqual(secondLine?.top ?? 0);
  });

  it('gives the text regions the lines were made from', async () => {
    const { textRegions, lines } = await findWritingLines(
      darkPixelDetector,
      cropWithWriting(TWO_LINES),
    );

    const sortedRegions = [...textRegions].sort((first, second) => first.top - second.top);
    expect(lines).toHaveLength(2);
    expect(sortedRegions).toHaveLength(TWO_LINES.length);
    sortedRegions.forEach((region, index) => {
      const writing = TWO_LINES[index];
      expect(region.top).toBeLessThanOrEqual(writing?.top ?? 0);
      expect(region.bottom).toBeGreaterThanOrEqual(writing?.bottom ?? 0);
      expect(region.left).toBeLessThanOrEqual(writing?.left ?? 0);
      expect(region.right).toBeGreaterThanOrEqual(writing?.right ?? 0);
    });
  });

  it('finds no text and no line in a crop with no writing', async () => {
    expect(await findWritingLines(darkPixelDetector, cropWithWriting([], 1))).toEqual({
      textRegions: [],
      lines: [],
    });
  });
});

describe('createWritingLineFinder', () => {
  it('finds lines with the model at the path it is given', async () => {
    const requestedPaths: string[] = [];
    const findLines = createWritingLineFinder({
      modelPath: '/models/det.onnx',
      loadDetector: async (modelPath) => {
        requestedPaths.push(modelPath);
        return darkPixelDetector;
      },
    });

    expect((await findLines(cropWithWriting(TWO_LINES))).lines).toHaveLength(2);
    expect(requestedPaths).toEqual(['/models/det.onnx']);
  });

  it('finds no lines without a model', async () => {
    const findLines = createWritingLineFinder({
      modelPath: undefined,
      loadDetector: async () => darkPixelDetector,
    });

    expect(await findLines(cropWithWriting(TWO_LINES))).toEqual(NO_WRITING_LINES_FOUND);
  });

  it.each([
    [
      'cannot load',
      async (): Promise<DetectionModel> => {
        throw new Error('no such file');
      },
    ],
    [
      'fails to run',
      async (): Promise<DetectionModel> => ({
        findText: async () => {
          throw new Error('bad input');
        },
      }),
    ],
  ])('finds no lines while the model %s, so the ruled lines are used', async (_, loadDetector) => {
    const findLines = createWritingLineFinder({ modelPath: '/models/det.onnx', loadDetector });

    expect(await findLines(cropWithWriting(TWO_LINES))).toEqual(NO_WRITING_LINES_FOUND);
  });
});
