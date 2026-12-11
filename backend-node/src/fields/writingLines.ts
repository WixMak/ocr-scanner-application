import type { ComponentStats } from '../shared/components.js';
import { findInk, MIN_PRINTED_HORIZONTAL_LINE_PX, openWithLine } from './ink.js';
import { cv } from '../shared/openCv.js';
import {
  countNonZeroPerRow,
  createRaster,
  fromMat,
  toMat,
  withMatScope,
  type Raster,
  type RowRange,
} from '../shared/raster.js';
import { findDarkComponents, MIN_WRITING_BLOB_AREA_PX } from './writingBox.js';

// A printed line across at least this share of the field is one of its ruled lines or the box's
// own border; a label's underline or a comb cell's top is shorter.
const MIN_RULED_LINE_SHARE_OF_FIELD_WIDTH = 0.5;
// Rows between two ruled lines hold a line of writing only when this tall: the strip between a
// box border and the crop's 8 px margin does not.
const MIN_WRITING_LINE_HEIGHT_PX = 20;
// Another line's writing is whitened this far past its blobs, taking their blurred edges with it.
const OTHER_LINE_EDGE_PX = 2;
const WHITE = 255;
const MASK_ON = 255;
const BACKGROUND_LABEL = 0;

const isRuledLineRow = (blankCrop: Raster): boolean[] => {
  const minLineInk = blankCrop.width * MIN_RULED_LINE_SHARE_OF_FIELD_WIDTH;
  const horizontalLines = withMatScope((track) =>
    fromMat(openWithLine(findInk(blankCrop, track), MIN_PRINTED_HORIZONTAL_LINE_PX, 1, track)),
  );
  return countNonZeroPerRow(horizontalLines).map((lineInk) => lineInk >= minLineInk);
};

const isTallEnoughForWriting = ({ top, bottom }: RowRange): boolean =>
  bottom - top >= MIN_WRITING_LINE_HEIGHT_PX;

const findRowsBetweenLines = (isLineRow: readonly boolean[]): RowRange[] => {
  const between: RowRange[] = [];
  let top = 0;
  isLineRow.forEach((isLine, row) => {
    if (isLine) {
      between.push({ top, bottom: row });
      top = row + 1;
    }
  });
  between.push({ top, bottom: isLineRow.length });
  return between;
};

/**
 * The rows of a field's blank crop that each hold one line of writing: the rows between the
 * printed lines running across the field (ruled lines and the box's borders). A field ruled for
 * one line gives one band.
 */
export const findWritingLineBands = (blankCrop: Raster): RowRange[] =>
  findRowsBetweenLines(isRuledLineRow(blankCrop)).filter(isTallEnoughForWriting);

const distanceToBand = (row: number, { top, bottom }: RowRange): number =>
  Math.max(top - row, row - (bottom - 1), 0);

const findNearestBandIndex = (bands: readonly RowRange[], row: number): number => {
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  bands.forEach((band, index) => {
    const distance = distanceToBand(row, band);
    if (distance < nearestDistance) {
      nearestIndex = index;
      nearestDistance = distance;
    }
  });
  return nearestIndex;
};

const middleRow = ({ y, height }: ComponentStats): number => y + height / 2;

const whitenMaskedPixels = (crop: Raster, mask: Raster): Raster => {
  const data = crop.data.slice();
  mask.data.forEach((value, pixel) => {
    if (value !== 0) {
      data.fill(WHITE, pixel * crop.channels, (pixel + 1) * crop.channels);
    }
  });
  return { ...crop, data };
};

const widenMask = (mask: Raster): Raster =>
  withMatScope((track) => {
    const widened = track(new cv.Mat());
    const size = 2 * OTHER_LINE_EDGE_PX + 1;
    const kernel = track(cv.Mat.ones(size, size, cv.CV_8U));
    cv.dilate(toMat(mask, track), widened, kernel);
    return fromMat(widened);
  });

const maskLabels = (
  crop: Raster,
  labels: Int32Array,
  isMaskedLabel: (label: number) => boolean,
): Raster => {
  const mask = createRaster(crop.width, crop.height, 1, 0);
  labels.forEach((label, pixel) => {
    if (label !== BACKGROUND_LABEL && isMaskedLabel(label)) {
      mask.data[pixel] = MASK_ON;
    }
  });
  return mask;
};

/**
 * The crop once for each band with writing in it, top to bottom, with the other lines' writing
 * whitened. A blob of writing goes with the band nearest its middle, so a letter's tail hanging
 * past a ruled line stays with its own line. A crop with fewer than two bands, or no writing in
 * any, comes back whole.
 */
export const splitIntoWritingLines = (crop: Raster, bands: readonly RowRange[]): Raster[] => {
  if (bands.length < 2) {
    return [crop];
  }
  const { stats, labels } = findDarkComponents(crop);
  const bandIndexByLabel = stats.map((blob) => findNearestBandIndex(bands, middleRow(blob)));
  const hasWriting = (bandIndex: number): boolean =>
    stats.some(
      (blob, label) =>
        label !== BACKGROUND_LABEL &&
        bandIndexByLabel[label] === bandIndex &&
        blob.area >= MIN_WRITING_BLOB_AREA_PX,
    );
  const writtenBandIndexes = bands.map((_band, index) => index).filter(hasWriting);
  if (writtenBandIndexes.length === 0) {
    return [crop];
  }
  return writtenBandIndexes.map((bandIndex) => {
    const otherLines = maskLabels(crop, labels, (label) => bandIndexByLabel[label] !== bandIndex);
    return whitenMaskedPixels(crop, widenMask(otherLines));
  });
};
