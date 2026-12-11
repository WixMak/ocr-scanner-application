import type { Mat } from '@techstark/opencv-js';
import { findInk, MIN_RULE_LENGTH_PX, openWithLine, PRINTED_INK_MARGIN_PX } from './ink.js';
import { cv } from '../shared/openCv.js';
import {
  isEmptyRaster,
  toMat,
  withMatScope,
  type Raster,
  type RowRange,
  type TrackMat,
} from '../shared/raster.js';

// A line through a crossed-out value spans a couple of characters at least; character size
// follows the field's height.
const MIN_STRIKE_LENGTH_PER_FIELD_HEIGHT = 0.5;
const MIN_STRIKE_LENGTH_PX = 30;
const MAX_STRIKE_SLOPE_DEGREES = 15;
// A hand-drawn line wobbles and thins out in places, so short breaks don't end it...
const MAX_STRIKE_GAP_PX = 8;
// ...but along much of its length it must be thin ink, unlike a line joining up separate letters.
// Measured: lines through a real crossed-out comb 0.79-0.90, through drawn block capitals 0.56;
// lines through plain writing up to 0.67. Set low because the yes/no question confirms each one.
const MIN_THIN_INK_SHARE = 0.5;
const MAX_STRIKE_THICKNESS_PER_FIELD_HEIGHT = 0.1;
const STRIKE_WOBBLE_PX = 2;
// Crossed-out writing has ink above and below the line; an underline only has ink above it.
const NEIGHBOUR_REACH_PER_FIELD_HEIGHT = 0.25;
const MIN_NEIGHBOUR_INK_PER_STRIKE_PX = 0.5;
const HOUGH_DISTANCE_STEP_PX = 1;
const HOUGH_ANGLE_STEP = Math.PI / 180;
const HOUGH_VOTES_PER_STRIKE_PX = 0.5;
const VALUES_PER_LINE = 4;

export type FieldCrops = {
  filledCrop: Raster;
  blankCrop: Raster;
  printedInkCrop: Raster;
};

type LineSegment = { startX: number; startY: number; endX: number; endY: number };
type LinePoint = { row: number; column: number };

/**
 * Whether a long, nearly horizontal handwritten line runs through other writing, as when a value
 * is crossed out. A cheap first check: look-alikes such as a long "一" or "=" also pass it.
 */
export const hasStrikeThroughLine = (crops: FieldCrops): boolean => {
  if (isEmptyRaster(crops.filledCrop)) {
    return false;
  }
  return withMatScope((track) => {
    const fieldHeight = crops.filledCrop.height;
    const writingAcrossDividers = findWritingAcrossPrintedVerticals(crops, track);
    const writingOnly = track(new cv.Mat());
    cv.subtract(findInk(crops.filledCrop, track), toMat(crops.printedInkCrop, track), writingOnly);
    const neighbourReach = Math.round(fieldHeight * NEIGHBOUR_REACH_PER_FIELD_HEIGHT);
    return findStrikeCandidates(writingAcrossDividers, fieldHeight, track)
      .filter((line) => isMostlyThinInk(writingAcrossDividers, line, fieldHeight))
      .some((line) => hasWritingAboveAndBelow(writingOnly, line, neighbourReach));
  });
};

/**
 * Erasing a comb's printed dividers would cut a line across its cells into pieces, so printed
 * vertical lines are left in; they add no horizontal line of their own.
 */
const findWritingAcrossPrintedVerticals = (
  { filledCrop, blankCrop, printedInkCrop }: FieldCrops,
  track: TrackMat,
): Mat => {
  const printedVerticals = track(new cv.Mat());
  const marginSize = 2 * PRINTED_INK_MARGIN_PX + 1;
  const marginKernel = track(cv.Mat.ones(marginSize, marginSize, cv.CV_8U));
  cv.dilate(
    openWithLine(findInk(blankCrop, track), 1, MIN_RULE_LENGTH_PX, track),
    printedVerticals,
    marginKernel,
  );
  const printToErase = track(new cv.Mat());
  cv.subtract(toMat(printedInkCrop, track), printedVerticals, printToErase);
  const writing = track(new cv.Mat());
  cv.subtract(findInk(filledCrop, track), printToErase, writing);
  return writing;
};

const findStrikeCandidates = (writing: Mat, fieldHeight: number, track: TrackMat): LineSegment[] => {
  const minLength = Math.max(
    Math.round(fieldHeight * MIN_STRIKE_LENGTH_PER_FIELD_HEIGHT),
    MIN_STRIKE_LENGTH_PX,
  );
  const lines = track(new cv.Mat());
  cv.HoughLinesP(
    writing,
    lines,
    HOUGH_DISTANCE_STEP_PX,
    HOUGH_ANGLE_STEP,
    Math.round(minLength * HOUGH_VOTES_PER_STRIKE_PX),
    minLength,
    MAX_STRIKE_GAP_PX,
  );
  return toLineSegments(lines).filter(isNearlyHorizontal);
};

const toLineSegments = (lines: Mat): LineSegment[] =>
  Array.from({ length: lines.rows }, (_unused, index) => {
    const offset = index * VALUES_PER_LINE;
    const [startX = 0, startY = 0, endX = 0, endY = 0] = lines.data32S.slice(
      offset,
      offset + VALUES_PER_LINE,
    );
    return { startX, startY, endX, endY };
  });

const isNearlyHorizontal = (line: LineSegment): boolean => {
  const slopeDegrees =
    (Math.atan2(Math.abs(line.endY - line.startY), Math.abs(line.endX - line.startX)) * 180) /
    Math.PI;
  return slopeDegrees <= MAX_STRIKE_SLOPE_DEGREES;
};

/**
 * A strike is one thin stroke along most of its length. A line that only joins up separate
 * letters keeps meeting their upright strokes, or finds no ink at all between them.
 */
const isMostlyThinInk = (writing: Mat, line: LineSegment, fieldHeight: number): boolean => {
  const maxStrokeThickness = fieldHeight * MAX_STRIKE_THICKNESS_PER_FIELD_HEIGHT;
  const points = pointsAlong(line);
  const thinPoints = points.filter((point) => {
    const thickness = measureInkThicknessNear(writing, point);
    return thickness > 0 && thickness <= maxStrokeThickness;
  });
  return thinPoints.length / points.length >= MIN_THIN_INK_SHARE;
};

/** The longest vertical run of ink through the rows a wobbling line could take here. */
const measureInkThicknessNear = (writing: Mat, { row, column }: LinePoint): number => {
  let thickest = 0;
  for (let nearRow = row - STRIKE_WOBBLE_PX; nearRow <= row + STRIKE_WOBBLE_PX; nearRow += 1) {
    if (nearRow >= 0 && nearRow < writing.rows && writing.ucharAt(nearRow, column) > 0) {
      const run = findInkRunAt(writing, { row: nearRow, column });
      thickest = Math.max(thickest, run.bottom - run.top);
    }
  }
  return thickest;
};

/** The unbroken vertical run of ink through an inked pixel. */
const findInkRunAt = (writing: Mat, { row, column }: LinePoint): RowRange => {
  let top = row;
  let bottom = row + 1;
  while (top > 0 && writing.ucharAt(top - 1, column) > 0) {
    top -= 1;
  }
  while (bottom < writing.rows && writing.ucharAt(bottom, column) > 0) {
    bottom += 1;
  }
  return { top, bottom };
};

const lineLength = (line: LineSegment): number => Math.abs(line.endX - line.startX);

/** One point per column, since a strike is closer to horizontal than vertical. */
const pointsAlong = (line: LineSegment): LinePoint[] => {
  const length = Math.max(lineLength(line), 1);
  return Array.from({ length: length + 1 }, (_unused, step) => ({
    column: Math.round(line.startX + ((line.endX - line.startX) * step) / length),
    row: Math.round(line.startY + ((line.endY - line.startY) * step) / length),
  }));
};

const hasWritingAboveAndBelow = (writing: Mat, line: LineSegment, reach: number): boolean => {
  const minNeighbourInk = (lineLength(line) + 1) * MIN_NEIGHBOUR_INK_PER_STRIKE_PX;
  let inkAbove = 0;
  let inkBelow = 0;
  for (const point of pointsAlong(line)) {
    const stroke = findStrokeRowsNear(writing, point);
    inkAbove += countInkInColumn(writing, point.column, {
      top: stroke.top - reach,
      bottom: stroke.top,
    });
    inkBelow += countInkInColumn(writing, point.column, {
      top: stroke.bottom,
      bottom: stroke.bottom + reach,
    });
  }
  return inkAbove >= minNeighbourInk && inkBelow >= minNeighbourInk;
};

/** The rows of the line's own stroke in this column, so its thickness isn't counted as writing. */
const findStrokeRowsNear = (writing: Mat, { row, column }: LinePoint): RowRange => {
  const inkRow = findInkRowNear(writing, { row, column });
  if (inkRow === undefined) {
    return { top: row, bottom: row + 1 };
  }
  return findInkRunAt(writing, { row: inkRow, column });
};

const findInkRowNear = (writing: Mat, { row, column }: LinePoint): number | undefined => {
  for (let distance = 0; distance <= STRIKE_WOBBLE_PX; distance += 1) {
    const nearRows = [row - distance, row + distance].filter(
      (nearRow) => nearRow >= 0 && nearRow < writing.rows,
    );
    const inkRow = nearRows.find((nearRow) => writing.ucharAt(nearRow, column) > 0);
    if (inkRow !== undefined) {
      return inkRow;
    }
  }
  return undefined;
};

const countInkInColumn = (writing: Mat, column: number, rows: RowRange): number => {
  let inkPixels = 0;
  for (let row = Math.max(rows.top, 0); row < Math.min(rows.bottom, writing.rows); row += 1) {
    if (writing.ucharAt(row, column) > 0) {
      inkPixels += 1;
    }
  }
  return inkPixels;
};
