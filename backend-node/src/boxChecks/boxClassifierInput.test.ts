import { drawOn, drawRectangle, whitePage } from '../test/forms.js';
import {
  BOX_CLASSIFIER_INPUT_HEIGHT,
  BOX_CLASSIFIER_INPUT_WIDTH,
  cutGreyArea,
  findClassifierWindow,
  findPercentile,
  toBoxClassifierInput,
} from './boxClassifierInput.js';
import { cv } from '../shared/openCv.js';
import { createRaster } from '../shared/raster.js';

const BOX = { x: 100, y: 200, width: 300, height: 40 };

const inputAt = (input: Float32Array, row: number, column: number): number =>
  input[row * BOX_CLASSIFIER_INPUT_WIDTH + column] ?? Number.NaN;

describe('findClassifierWindow', () => {
  it('looks well above the box, for a correction, and a little around it', () => {
    expect(findClassifierWindow(BOX)).toEqual({ left: 84, top: 140, right: 416, bottom: 256 });
  });
});

describe('cutGreyArea', () => {
  it('fills the part of the area past the page with white', () => {
    const page = createRaster(10, 10, 3, 0);

    const cut = cutGreyArea(page, { left: -2, top: 8, right: 3, bottom: 12 });

    expect(cut).toMatchObject({ width: 5, height: 4, channels: 1 });
    expect(Array.from(cut.data.subarray(0, 5))).toEqual([255, 255, 0, 0, 0]);
    expect(Array.from(cut.data.subarray(15, 20))).toEqual([255, 255, 255, 255, 255]);
  });

  it('gives an all-white cut for an area wholly off the page', () => {
    const cut = cutGreyArea(createRaster(10, 10, 3, 0), { left: 20, top: 20, right: 24, bottom: 22 });

    expect(cut.data.every((level) => level === 255)).toBe(true);
  });
});

describe('findPercentile', () => {
  it('interpolates between the two nearest pixels, as numpy does', () => {
    const histogram = new Array<number>(256).fill(0);
    histogram[10] = 1;
    histogram[20] = 1;

    expect(findPercentile(histogram, 2, 50)).toBe(15);
    expect(findPercentile(histogram, 2, 100)).toBe(20);
  });

  it('gives white past the last pixel', () => {
    expect(findPercentile(new Array<number>(256).fill(0), 1, 50)).toBe(255);
  });
});

describe('toBoxClassifierInput', () => {
  it('gives a blank area as all paper', () => {
    const input = toBoxClassifierInput(whitePage(600, 800), BOX);

    expect(input).toHaveLength(BOX_CLASSIFIER_INPUT_HEIGHT * BOX_CLASSIFIER_INPUT_WIDTH);
    expect(input.every((value) => value === 0)).toBe(true);
  });

  it('gives ink near one, left-aligned with paper padding on the right', () => {
    const page = drawOn(whitePage(600, 800), (canvas) => {
      drawRectangle(canvas, [BOX.x, BOX.y], [BOX.x + BOX.width, BOX.y + BOX.height], {
        thickness: cv.FILLED,
      });
    });

    const input = toBoxClassifierInput(page, BOX);

    const window = findClassifierWindow(BOX);
    const windowWidth = Math.round(
      ((window.right - window.left) * BOX_CLASSIFIER_INPUT_HEIGHT) / (window.bottom - window.top),
    );
    expect(inputAt(input, 50, 60)).toBeGreaterThan(0.9);
    expect(inputAt(input, 5, 60)).toBe(0);
    expect(inputAt(input, 50, windowWidth + 5)).toBe(0);
  });

  it('squeezes a very wide area into the model’s width', () => {
    const wideBox = { x: 10, y: 100, width: 1500, height: 20 };
    const page = drawOn(whitePage(400, 1600), (canvas) => {
      drawRectangle(canvas, [wideBox.x, wideBox.y], [wideBox.x + wideBox.width, wideBox.y + wideBox.height], {
        thickness: cv.FILLED,
      });
    });

    const input = toBoxClassifierInput(page, wideBox);

    expect(inputAt(input, 45, BOX_CLASSIFIER_INPUT_WIDTH - 10)).toBeGreaterThan(0.9);
  });
});
