import { findLabelledComponents } from '../imaging/components.js';
import { cv } from '../imaging/openCv.js';
import { toGrayscale } from '../imaging/page.js';
import {
  createRaster,
  fromMat,
  toMat,
  withMatScope,
  type Raster,
  type RowRange,
} from '../imaging/raster.js';
import { groupIntoLines, type TextRegion } from './textLines.js';

// Every step here is paddle_training/detection.py's, so the app finds the lines that were measured.
export const DETECTION_CHANNEL_COUNT = 3;
// The model's input sides must be multiples of this (its feature maps halve five times).
const SIZE_MULTIPLE_PX = 32;
const MAX_PIXEL_VALUE = 255;
// Per input channel, as the model was trained.
const CHANNEL_NORMALISATION = [
  { mean: 0.485, spread: 0.229 },
  { mean: 0.456, spread: 0.224 },
  { mean: 0.406, spread: 0.225 },
] as const;
// PaddleOCR's defaults for turning text probabilities into boxes: pixels above TEXT_THRESHOLD are
// text, a region is kept when its mean probability reaches MIN_REGION_SCORE, and the model's regions
// are shrunk text, grown back by UNCLIP_RATIO (area x ratio / perimeter on every side).
const TEXT_THRESHOLD = 0.3;
const MIN_REGION_SCORE = 0.6;
const UNCLIP_RATIO = 1.5;
const MIN_REGION_SIDE_PX = 3;
const MASK_ON = 255;

/** A crop as the detection model takes it: RGB planes, one after another, normalised per channel. */
export type DetectionInput = {
  pixels: Float32Array;
  height: number;
  width: number;
};

/** For each pixel of the model input, how likely it is to be text. */
export type TextProbabilityMap = {
  values: Float32Array;
  height: number;
  width: number;
};

export type DetectionModel = {
  findText: (input: DetectionInput) => Promise<TextProbabilityMap>;
};

/** Where the detection model found text in a crop, and the rows of each line of writing it makes. */
export type DetectedWritingLines = {
  textRegions: TextRegion[];
  /** Top to bottom; none when it cannot tell. */
  lines: RowRange[];
};

export type WritingLineFinder = (crop: Raster) => Promise<DetectedWritingLines>;

export const NO_WRITING_LINES_FOUND: DetectedWritingLines = { textRegions: [], lines: [] };

const roundToSizeMultiple = (length: number): number =>
  Math.max(Math.round(length / SIZE_MULTIPLE_PX) * SIZE_MULTIPLE_PX, SIZE_MULTIPLE_PX);

const resizeToSizeMultiples = (crop: Raster): Raster =>
  withMatScope((track) => {
    const resized = track(new cv.Mat());
    const size = new cv.Size(roundToSizeMultiple(crop.width), roundToSizeMultiple(crop.height));
    cv.resize(toMat(toGrayscale(crop), track), resized, size, 0, 0, cv.INTER_LINEAR);
    return fromMat(resized);
  });

/**
 * The crop in grey at its own size rounded to multiples of 32, normalised per channel. A field crop
 * is already about the size the model reads text at, so it is not scaled up or down further.
 */
export const toDetectionInput = (crop: Raster): DetectionInput => {
  const resized = resizeToSizeMultiples(crop);
  const planeSize = resized.width * resized.height;
  const pixels = new Float32Array(DETECTION_CHANNEL_COUNT * planeSize);
  CHANNEL_NORMALISATION.forEach(({ mean, spread }, channel) => {
    resized.data.forEach((value, pixel) => {
      pixels[channel * planeSize + pixel] = (value / MAX_PIXEL_VALUE - mean) / spread;
    });
  });
  return { pixels, height: resized.height, width: resized.width };
};

const toTextMask = ({ values, height, width }: TextProbabilityMap): Raster => {
  const mask = createRaster(width, height, 1, 0);
  values.forEach((probability, pixel) => {
    if (probability > TEXT_THRESHOLD) {
      mask.data[pixel] = MASK_ON;
    }
  });
  return mask;
};

const totalProbabilityPerLabel = (
  labels: Int32Array,
  { values }: TextProbabilityMap,
  labelCount: number,
): number[] => {
  const totals = new Array<number>(labelCount).fill(0);
  labels.forEach((label, pixel) => {
    totals[label] = (totals[label] ?? 0) + (values[pixel] ?? 0);
  });
  return totals;
};

/** The region grown back to the text's size, as PaddleOCR unclips its boxes. */
const growRegion = ({ top, bottom, left, right }: TextRegion): TextRegion => {
  const width = right - left;
  const height = bottom - top;
  const distance = (width * height * UNCLIP_RATIO) / (2 * (width + height));
  return {
    top: top - distance,
    bottom: bottom + distance,
    left: left - distance,
    right: right + distance,
  };
};

const scaleToCrop = (
  region: TextRegion,
  map: TextProbabilityMap,
  { height, width }: Pick<Raster, 'height' | 'width'>,
): TextRegion => {
  const rowScale = height / map.height;
  const columnScale = width / map.width;
  return {
    top: Math.max(Math.round(region.top * rowScale), 0),
    bottom: Math.min(Math.round(region.bottom * rowScale), height),
    left: Math.max(Math.round(region.left * columnScale), 0),
    right: Math.min(Math.round(region.right * columnScale), width),
  };
};

/** Every confident region of text, in crop pixels. */
export const findTextRegions = (
  map: TextProbabilityMap,
  cropSize: Pick<Raster, 'height' | 'width'>,
): TextRegion[] => {
  const { stats, labels } = withMatScope((track) =>
    findLabelledComponents(toMat(toTextMask(map), track), track),
  );
  const totalProbabilities = totalProbabilityPerLabel(labels, map, stats.length);
  return stats.flatMap(({ x, y, width, height, area }, label) => {
    const isBackground = label === 0;
    const isTooSmall = Math.min(width, height) < MIN_REGION_SIDE_PX;
    const isUnsure = (totalProbabilities[label] ?? 0) / area < MIN_REGION_SCORE;
    if (isBackground || isTooSmall || isUnsure) {
      return [];
    }
    const region = { top: y, bottom: y + height, left: x, right: x + width };
    return [scaleToCrop(growRegion(region), map, cropSize)];
  });
};

/** The text in an erased field crop and the lines of writing it makes; none when there is none. */
export const findWritingLines = async (
  model: DetectionModel,
  crop: Raster,
): Promise<DetectedWritingLines> => {
  const textRegions = findTextRegions(await model.findText(toDetectionInput(crop)), crop);
  return { textRegions, lines: groupIntoLines(textRegions) };
};

/**
 * Finds the lines with the detection model at `modelPath`. Without one, or while it cannot load or
 * run, it finds none, so the reader falls back to the blank form's ruled lines: finding lines only
 * helps reading, so it never stops a field from being read.
 */
export const createWritingLineFinder =
  ({
    modelPath,
    loadDetector,
  }: {
    modelPath: string | undefined;
    loadDetector: (modelPath: string) => Promise<DetectionModel>;
  }): WritingLineFinder =>
  async (crop) => {
    if (modelPath === undefined) {
      return NO_WRITING_LINES_FOUND;
    }
    try {
      return await findWritingLines(await loadDetector(modelPath), crop);
    } catch {
      return NO_WRITING_LINES_FOUND;
    }
  };
