import {
  findLabelledComponents,
  type ComponentStats,
  type LabelledComponents,
} from '../shared/components.js';
import { cv } from '../shared/openCv.js';
import { toGrayscale } from '../pages/page.js';
import { sliceRaster, toMat, withMatScope, type Raster } from '../shared/raster.js';

// The same rule as the Paddle training data (paddle_training/model_input.py): blobs of pixels darker
// than this and at least this big are writing; smaller marks this close to them are kept too (a
// full stop, the dot of an i). The level is light enough to keep a faintly written character:
// trimming too little only leaves paper, trimming too much cuts off a character. The margin covers
// a printed line and the 4 px erased around it, so letter bottoms resting on a line, erased where
// the writing is looked for, stay in the crop.
const WRITING_INK_LEVEL = 220;
const MAX_VALUE = 255;
export const MIN_WRITING_BLOB_AREA_PX = 25;
const NEAR_WRITING_PX = 12;
export const WRITING_MARGIN_PX = 8;

type Edges = { left: number; top: number; right: number; bottom: number };

const toEdges = ({ x, y, width, height }: ComponentStats): Edges => ({
  left: x,
  top: y,
  right: x + width,
  bottom: y + height,
});

const enclose = (edges: readonly Edges[]): Edges => ({
  left: Math.min(...edges.map(({ left }) => left)),
  top: Math.min(...edges.map(({ top }) => top)),
  right: Math.max(...edges.map(({ right }) => right)),
  bottom: Math.max(...edges.map(({ bottom }) => bottom)),
});

const isNear = (mark: Edges, writing: Edges): boolean =>
  mark.left < writing.right + NEAR_WRITING_PX &&
  mark.right > writing.left - NEAR_WRITING_PX &&
  mark.top < writing.bottom + NEAR_WRITING_PX &&
  mark.bottom > writing.top - NEAR_WRITING_PX;

/** Blobs of pixels dark enough to be writing, with each pixel's blob; the first entry is the background. */
export const findDarkComponents = (image: Raster): LabelledComponents =>
  withMatScope((track) => {
    const dark = track(new cv.Mat());
    cv.threshold(
      toMat(toGrayscale(image), track),
      dark,
      WRITING_INK_LEVEL - 1,
      MAX_VALUE,
      cv.THRESH_BINARY_INV,
    );
    return findLabelledComponents(dark, track);
  });

const findDarkBlobs = (image: Raster): ComponentStats[] => findDarkComponents(image).stats.slice(1);

/**
 * The box around the writing in a crop whose print is erased, or undefined when there is none.
 * Dust specks and the near-white left by erased print are not writing.
 */
const findWritingEdges = (writing: Raster): Edges | undefined => {
  const blobs = findDarkBlobs(writing);
  const bigBlobs = blobs.filter(({ area }) => area >= MIN_WRITING_BLOB_AREA_PX).map(toEdges);
  if (bigBlobs.length === 0) {
    return undefined;
  }
  const writingEdges = enclose(bigBlobs);
  const nearMarks = blobs
    .filter(({ area }) => area < MIN_WRITING_BLOB_AREA_PX)
    .map(toEdges)
    .filter((mark) => isNear(mark, writingEdges));
  return enclose([writingEdges, ...nearMarks]);
};

/**
 * The crop cut to the writing plus a margin, so a tall field box (label area and all) shrinks to
 * the line that was written. The writing is found in `writing`, the crop itself by default; pass
 * the erased crop to cut a crop whose printed lines were kept. A crop with no writing is unchanged.
 */
export const cropToWriting = (crop: Raster, writing: Raster = crop): Raster => {
  const edges = findWritingEdges(writing);
  if (edges === undefined) {
    return crop;
  }
  return sliceRaster(
    crop,
    {
      top: Math.max(edges.top - WRITING_MARGIN_PX, 0),
      bottom: Math.min(edges.bottom + WRITING_MARGIN_PX, crop.height),
    },
    {
      left: Math.max(edges.left - WRITING_MARGIN_PX, 0),
      right: Math.min(edges.right + WRITING_MARGIN_PX, crop.width),
    },
  );
};
