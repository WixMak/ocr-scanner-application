import { maxBy, minBy } from '../shared/ordering.js';
import { roundHalfToEven } from '../shared/rounding.js';
import { readComponentStats } from '../shared/components.js';
import { cv } from '../shared/openCv.js';
import { toGrayscale } from './page.js';
import { sliceRaster, toMat, withMatScope, type Raster } from '../shared/raster.js';

// The forms print a row of solid squares along the bottom: one square in each corner,
// and between them one square per page number (page 3 has three).
const MARK_BAND_HEIGHT_RATIO = 0.12;
const MIN_MARK_SIZE_PX = 20;
const MAX_MARK_SIZE_PX = 60;
const MAX_MARK_ASPECT_RATIO = 1.6;
const MIN_MARK_FILL_RATIO = 0.85;
const CORNER_MARK_EDGE_RATIO = 0.15;
const MAX_VALUE = 255;

type Mark = {
  left: number;
  right: number;
  centerX: number;
  centerY: number;
  height: number;
};

/** Count the page-number squares between the two corner squares at the foot of the page. */
export const readPageNumber = (page: Raster): number | null => {
  const marks = findSolidSquares(page);
  const leftCorner = minBy(marks, (mark) => mark.left);
  const rightCorner = maxBy(marks, (mark) => mark.right);
  if (marks.length < 2 || leftCorner === undefined || rightCorner === undefined) {
    return null;
  }
  if (!areCornerMarks(leftCorner, rightCorner, page.width)) {
    return null;
  }
  const numberMarks = marks.filter(
    (mark) =>
      leftCorner.right < mark.left &&
      mark.right < rightCorner.left &&
      isInRowOf(mark, leftCorner, rightCorner),
  );
  return numberMarks.length > 0 ? numberMarks.length : null;
};

const findSolidSquares = (page: Raster): Mark[] => {
  const gray = toGrayscale(page);
  const bandTop = roundHalfToEven(gray.height * (1 - MARK_BAND_HEIGHT_RATIO));
  const band = sliceRaster(gray, { top: bandTop, bottom: gray.height });
  const components = withMatScope((track) => {
    const ink = track(new cv.Mat());
    cv.threshold(toMat(band, track), ink, 0, MAX_VALUE, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
    return readComponentStats(ink, track);
  });
  return components
    .slice(1)
    .filter((component) => isSolidSquare(component.width, component.height, component.area))
    .map((component) => ({
      left: component.x,
      right: component.x + component.width,
      centerX: component.x + component.width / 2,
      centerY: bandTop + component.y + component.height / 2,
      height: component.height,
    }));
};

const isSolidSquare = (width: number, height: number, area: number): boolean => {
  const isMarkSized = [width, height].every(
    (side) => MIN_MARK_SIZE_PX <= side && side <= MAX_MARK_SIZE_PX,
  );
  if (!isMarkSized) {
    return false;
  }
  const isSquarish = Math.max(width, height) / Math.min(width, height) <= MAX_MARK_ASPECT_RATIO;
  return isSquarish && area / (width * height) >= MIN_MARK_FILL_RATIO;
};

const areCornerMarks = (leftCorner: Mark, rightCorner: Mark, pageWidth: number): boolean => {
  const edgeWidth = pageWidth * CORNER_MARK_EDGE_RATIO;
  return leftCorner.centerX < edgeWidth && rightCorner.centerX > pageWidth - edgeWidth;
};

/** Follow the line through both corners, so a slightly skewed scan still counts every mark. */
const isInRowOf = (mark: Mark, leftCorner: Mark, rightCorner: Mark): boolean => {
  const progress =
    (mark.centerX - leftCorner.centerX) / (rightCorner.centerX - leftCorner.centerX);
  const rowY = leftCorner.centerY + progress * (rightCorner.centerY - leftCorner.centerY);
  return Math.abs(mark.centerY - rowY) <= leftCorner.height / 2;
};
