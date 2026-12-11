import { bottomEdge, rightEdge } from '../shared/boundingBox.js';
import type { BoundingBox } from '../shared/schemas.js';
import { roundHalfToEven } from '../shared/rounding.js';
import { cv } from '../shared/openCv.js';
import { toGrayscale } from '../pages/page.js';
import { createRaster, sliceRaster, withMatScope, type Raster } from '../shared/raster.js';

// The box classifier was trained on crops made by box-classifier's crop.py; this must stay the
// same as that file, or the model sees images unlike the ones it learned from.
export const BOX_CLASSIFIER_INPUT_HEIGHT = 64;
export const BOX_CLASSIFIER_INPUT_WIDTH = 512;
// Corrections are written above a struck-through value, so the model looks well above the box.
const TOP_MARGIN_PER_BOX_HEIGHT = 1.5;
const BOTTOM_MARGIN_PER_BOX_HEIGHT = 0.4;
const SIDE_MARGIN_PER_BOX_HEIGHT = 0.4;
const PAPER_PERCENTILE = 90;
const DARKEST_PERCENTILE = 1;
// Keeps faint marks on a nearly blank crop from being stretched to full black.
const MIN_INK_CONTRAST = 40;
const WHITE_LEVEL = 255;
const GREY_LEVEL_COUNT = 256;
const PERCENT = 100;

/** Page pixels; unlike a bounding box, it may reach past the page's edges. */
export type PageArea = { left: number; top: number; right: number; bottom: number };

/** The area the model looks at around a field's printed box. */
export const findClassifierWindow = (box: BoundingBox): PageArea => {
  const boxHeight = Math.max(1, box.height);
  return {
    left: roundHalfToEven(box.x - SIDE_MARGIN_PER_BOX_HEIGHT * boxHeight),
    top: roundHalfToEven(box.y - TOP_MARGIN_PER_BOX_HEIGHT * boxHeight),
    right: roundHalfToEven(rightEdge(box) + SIDE_MARGIN_PER_BOX_HEIGHT * boxHeight),
    bottom: roundHalfToEven(bottomEdge(box) + BOTTOM_MARGIN_PER_BOX_HEIGHT * boxHeight),
  };
};

/**
 * The model input for a field box on a page lined up with its blank form, at 200 dpi: grey, ink
 * near 1 and paper 0, scaled to 64 px high, left-aligned in 512 columns with zeros on the right.
 */
export const toBoxClassifierInput = (page: Raster, box: BoundingBox): Float32Array =>
  fitToModelInput(scaleInkFromPaper(cutGreyArea(page, findClassifierWindow(box))));

/** The area's pixels in grey, white where the area runs past the page. */
export const cutGreyArea = (page: Raster, area: PageArea): Raster => {
  const cut = createRaster(area.right - area.left, area.bottom - area.top, 1, WHITE_LEVEL);
  const onPage = {
    left: Math.max(area.left, 0),
    top: Math.max(area.top, 0),
    right: Math.min(area.right, page.width),
    bottom: Math.min(area.bottom, page.height),
  };
  if (onPage.right <= onPage.left || onPage.bottom <= onPage.top) {
    return cut;
  }
  const pagePart = toGrayscale(
    sliceRaster(
      page,
      { top: onPage.top, bottom: onPage.bottom },
      { left: onPage.left, right: onPage.right },
    ),
  );
  for (let row = 0; row < pagePart.height; row += 1) {
    const cutRowStart = (onPage.top - area.top + row) * cut.width + (onPage.left - area.left);
    const pageRow = pagePart.data.subarray(row * pagePart.width, (row + 1) * pagePart.width);
    cut.data.set(pageRow, cutRowStart);
  }
  return cut;
};

type FloatImage = { width: number; height: number; pixels: Float32Array };

/** Paper brightness is measured per crop, so a dim phone photo and a clean scan look alike. */
const scaleInkFromPaper = (grey: Raster): FloatImage => {
  const histogram = countGreyLevels(grey);
  const paper = findPercentile(histogram, grey.data.length, PAPER_PERCENTILE);
  const darkest = findPercentile(histogram, grey.data.length, DARKEST_PERCENTILE);
  const contrast = Math.max(paper - darkest, MIN_INK_CONTRAST);
  const pixels = Float32Array.from(grey.data, (level) =>
    Math.min(Math.max((paper - level) / contrast, 0), 1),
  );
  return { width: grey.width, height: grey.height, pixels };
};

const countGreyLevels = (grey: Raster): number[] => {
  const histogram = new Array<number>(GREY_LEVEL_COUNT).fill(0);
  for (const level of grey.data) {
    histogram[level] = (histogram[level] ?? 0) + 1;
  }
  return histogram;
};

/** The grey level at a percentile, between the two nearest pixels as numpy's default does. */
export const findPercentile = (histogram: number[], pixelCount: number, percent: number): number => {
  const position = (percent / PERCENT) * (pixelCount - 1);
  const lowerRank = Math.floor(position);
  const lowerLevel = findLevelAtRank(histogram, lowerRank);
  const upperLevel = findLevelAtRank(histogram, Math.ceil(position));
  return lowerLevel + (upperLevel - lowerLevel) * (position - lowerRank);
};

/** The grey level of the pixel at this place when all pixels are sorted darkest first. */
const findLevelAtRank = (histogram: number[], rank: number): number => {
  let pixelsSoFar = 0;
  for (let level = 0; level < histogram.length; level += 1) {
    pixelsSoFar += histogram[level] ?? 0;
    if (pixelsSoFar > rank) {
      return level;
    }
  }
  return WHITE_LEVEL;
};

/** A crop wider than 8:1 is squeezed to fit the 512 columns. */
const fitToModelInput = (image: FloatImage): Float32Array => {
  const scaledWidth = Math.min(
    BOX_CLASSIFIER_INPUT_WIDTH,
    Math.max(
      1,
      roundHalfToEven((image.width * BOX_CLASSIFIER_INPUT_HEIGHT) / Math.max(1, image.height)),
    ),
  );
  const resized = resizeByArea(image, scaledWidth);
  const input = new Float32Array(BOX_CLASSIFIER_INPUT_HEIGHT * BOX_CLASSIFIER_INPUT_WIDTH);
  for (let row = 0; row < BOX_CLASSIFIER_INPUT_HEIGHT; row += 1) {
    const resizedRow = resized.subarray(row * scaledWidth, (row + 1) * scaledWidth);
    input.set(resizedRow, row * BOX_CLASSIFIER_INPUT_WIDTH);
  }
  return input;
};

const resizeByArea = (image: FloatImage, width: number): Float32Array =>
  withMatScope((track) => {
    const source = track(cv.matFromArray(image.height, image.width, cv.CV_32FC1, image.pixels));
    const resized = track(new cv.Mat());
    const size = new cv.Size(width, BOX_CLASSIFIER_INPUT_HEIGHT);
    cv.resize(source, resized, size, 0, 0, cv.INTER_AREA);
    return resized.data32F.slice();
  });
