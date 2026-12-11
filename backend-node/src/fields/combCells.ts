import type { Mat } from '@techstark/opencv-js';
import { findInk, MIN_PRINTED_HORIZONTAL_LINE_PX, MIN_RULE_LENGTH_PX, openWithLine } from './ink.js';
import { cv } from '../shared/openCv.js';
import { countNonZeroPerRow, fromMat, withMatScope, type Raster, type TrackMat } from '../shared/raster.js';

// A field crop has an 8 px margin, so a divider starting this close to either side is the field
// box's own border, not a wall between two cells.
const BORDER_ZONE_PX = 10;
// Two walls inside the box make at least three cells; one could be a table's column rule.
const MIN_COMB_DIVIDERS = 2;
// How far a wall's end may stop short of the line it stands on, for scan blur and thin print.
const WALL_JOIN_GAP_PX = 3;

/**
 * Whether the blank form prints walls between character cells across the field, as a comb does:
 * full cells or ticks rising from the base line.
 */
export const hasCombCells = (blankCrop: Raster): boolean =>
  countDividersInside(blankCrop) >= MIN_COMB_DIVIDERS;

const countDividersInside = (blankCrop: Raster): number => {
  if (blankCrop.width <= 2 * BORDER_ZONE_PX) {
    return 0;
  }
  const isWallColumn = countWallInkPerColumn(blankCrop).map((wallInk) => wallInk > 0);
  const insideEnd = blankCrop.width - BORDER_ZONE_PX;
  const insideColumns = isWallColumn.slice(BORDER_ZONE_PX, insideEnd);
  const columnsToTheLeft = isWallColumn.slice(BORDER_ZONE_PX - 1, insideEnd - 1);
  const wallStarts = insideColumns.filter(
    (isWall, index) => isWall && columnsToTheLeft[index] !== true,
  );
  return wallStarts.length;
};

/**
 * Upright printed lines that meet a horizontal one, as cell walls meet the base line or the cells'
 * top and bottom. Upright strokes of printed letters can be as long, but stand free.
 */
const countWallInkPerColumn = (blankCrop: Raster): number[] =>
  countNonZeroPerRow(
    withMatScope((track) => {
      const ink = findInk(blankCrop, track);
      const uprightLines = openWithLine(ink, 1, MIN_RULE_LENGTH_PX, track);
      const horizontalLines = openWithLine(ink, MIN_PRINTED_HORIZONTAL_LINE_PX, 1, track);
      const wallJoins = track(new cv.Mat());
      cv.bitwise_and(uprightLines, widenUpAndDown(horizontalLines, track), wallJoins);
      const columnsAsRows = track(new cv.Mat());
      cv.transpose(wallJoins, columnsAsRows);
      return fromMat(columnsAsRows);
    }),
  );

const widenUpAndDown = (mask: Mat, track: TrackMat): Mat => {
  const widened = track(new cv.Mat());
  const kernel = track(cv.Mat.ones(2 * WALL_JOIN_GAP_PX + 1, 1, cv.CV_8U));
  cv.dilate(mask, widened, kernel);
  return widened;
};
