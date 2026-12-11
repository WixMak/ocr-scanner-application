import type { Mat } from '@techstark/opencv-js';
import { bottomEdge, rightEdge } from '../shared/boundingBox.js';
import type { BoundingBox } from '../shared/schemas.js';
import { findLabelledComponents, type ComponentStats } from '../shared/components.js';
import { cv } from '../shared/openCv.js';
import { toGrayscale } from '../pages/page.js';
import {
  fromMat,
  isEmptyRaster,
  toMat,
  withMatScope,
  type Raster,
  type TrackMat,
} from '../shared/raster.js';

const ADAPTIVE_BLOCK_SIZE = 31;
const ADAPTIVE_OFFSET = 15;
const RULE_HORIZONTAL_FRACTION = 4;
const RULE_VERTICAL_FRACTION = 2;
export const MIN_RULE_LENGTH_PX = 20;
const RULE_DILATION_PX = 5;
const MAX_VALUE = 255;
const WHITE = 255;
// Added ink is measured against the field height squared (roughly one written character), so a
// short value like "1" in a wide box still counts. Blank fields measure ~0.001, one digit ~0.016.
const MIN_ADDED_INK_PER_CHARACTER_AREA = 0.01;
// Printed ink is widened by this much before it is erased, so a small misalignment between the
// scan and the blank form doesn't leave fragments of a label for OCR to read.
export const PRINTED_INK_MARGIN_PX = 4;
// Printed horizontal strokes this long are lines (underlines, box borders, comb cells), not
// letters; vertical ones use MIN_RULE_LENGTH_PX, which already tells comb dividers from letters.
// The Paddle training data uses the same lengths (paddle_training/crops.py).
export const MIN_PRINTED_HORIZONTAL_LINE_PX = 40;
// Along a printed line only the line as scanned is erased: ink in the line's margin running this
// far along it. Shorter ink there is writing touching or crossing the line, and is kept.
const MIN_SCANNED_LINE_RUN_PX = MIN_RULE_LENGTH_PX;
// Printed lines are looked for in the scan this far either side of where the blank form has them:
// further than the print margin, as only the scanned line is erased there, not writing near it.
// Bent paper moves rules up and down more than comb dividers sideways; a wider margin for
// dividers erased pen strokes beside them. Tuned on the reading set (npm run score-reading).
const HORIZONTAL_LINE_SEARCH_MARGIN_PX = 8;
const VERTICAL_LINE_SEARCH_MARGIN_PX = 6;
// The scanned line is widened by this much to take its blurred edges with it.
const SCANNED_LINE_EDGE_PX = 1;
// Writing on both sides of a printed line closer than this crosses it: the line is kept there.
const MAX_LINE_CROSSING_GAP_PX = 2 * PRINTED_INK_MARGIN_PX + 1;
// Ink in a line's margin is kept only as part of writing with at least this much outside the
// margin, as writing touching the line has; bits of a bent line leaving the margin have less.
// The same size as the smallest writing blob in writingBox.ts.
const MIN_WRITING_OUTSIDE_LINE_MARGIN_PX = 25;

/** Masks of a field's blank-form print, cropped like the filled field. */
export type PrintToErase = {
  /** Printed text, ticks and other marks, erased whole. */
  printedMarksCrop: Raster;
  /** The margin around printed lines (findPrintedLineMargin), where only the scanned line is erased. */
  printedLineMarginCrop: Raster;
};

/** Count ink pixels, ignoring the printed underlines and box borders of the form. */
export const countWrittenInk = (image: Raster): number => {
  if (isEmptyRaster(image)) {
    return 0;
  }
  return withMatScope((track) => {
    const inkMask = findInk(image, track);
    const notRules = track(new cv.Mat());
    cv.bitwise_not(findRules(inkMask, track), notRules);
    const writing = track(new cv.Mat());
    cv.bitwise_and(inkMask, notRules, writing);
    return cv.countNonZero(writing);
  });
};

const widenByPrintMargin = (mask: Mat, track: TrackMat): Raster =>
  fromMat(widenBy(mask, PRINTED_INK_MARGIN_PX, track));

/** Mask everything printed on the blank form, widened to cover a small misalignment. */
export const findPrintedInk = (blankPage: Raster): Raster =>
  withMatScope((track) => widenByPrintMargin(findInk(blankPage, track), track));

/**
 * Mask the blank form's straight lines: underlines, box borders and comb cells. They are widened
 * as much as printed ink is, so a scan line a few pixels off still falls outside what is erased.
 */
export const findPrintedLines = (blankPage: Raster): Raster =>
  withMatScope((track) => widenByPrintMargin(findLinesIn(findInk(blankPage, track), track), track));

/** Where to look for the blank form's straight lines in a scan: a margin either side of them. */
export const findPrintedLineMargin = (blankPage: Raster): Raster =>
  withMatScope((track) => {
    const ink = findInk(blankPage, track);
    const horizontalLines = openWithLine(ink, MIN_PRINTED_HORIZONTAL_LINE_PX, 1, track);
    const verticalLines = openWithLine(ink, 1, MIN_RULE_LENGTH_PX, track);
    const margin = track(new cv.Mat());
    cv.bitwise_or(
      widenAcross(
        horizontalLines,
        {
          rowsPx: HORIZONTAL_LINE_SEARCH_MARGIN_PX,
          columnsPx: PRINTED_INK_MARGIN_PX,
        },
        track,
      ),
      widenAcross(
        verticalLines,
        {
          rowsPx: PRINTED_INK_MARGIN_PX,
          columnsPx: VERTICAL_LINE_SEARCH_MARGIN_PX,
        },
        track,
      ),
      margin,
    );
    return fromMat(margin);
  });

type Margins = { rowsPx: number; columnsPx: number };

const widenAcross = (mask: Mat, { rowsPx, columnsPx }: Margins, track: TrackMat): Mat => {
  const widened = track(new cv.Mat());
  const kernel = track(cv.Mat.ones(2 * rowsPx + 1, 2 * columnsPx + 1, cv.CV_8U));
  cv.dilate(mask, widened, kernel);
  return widened;
};

const widenBy = (mask: Mat, marginPx: number, track: TrackMat): Mat =>
  widenAcross(mask, { rowsPx: marginPx, columnsPx: marginPx }, track);

/**
 * Mask the blank form's print other than its straight lines: text, comb ticks and other marks,
 * widened as printed ink is. Where a mark meets a line, its margin covers the join.
 */
export const findPrintedMarks = (blankPage: Raster): Raster =>
  withMatScope((track) => {
    const ink = findInk(blankPage, track);
    const marks = track(new cv.Mat());
    cv.subtract(ink, findLinesIn(ink, track), marks);
    return widenByPrintMargin(marks, track);
  });

const findLinesIn = (ink: Mat, track: TrackMat): Mat => {
  const lines = track(new cv.Mat());
  cv.bitwise_or(
    openWithLine(ink, MIN_PRINTED_HORIZONTAL_LINE_PX, 1, track),
    openWithLine(ink, 1, MIN_RULE_LENGTH_PX, track),
    lines,
  );
  return lines;
};

/** The print to erase, less the printed lines: erasing it leaves the lines in. */
export const leaveOutPrintedLines = (printToErase: Raster, printedLines: Raster): Raster =>
  withMatScope((track) => {
    const textOnly = track(new cv.Mat());
    cv.subtract(toMat(printToErase, track), toMat(printedLines, track), textOnly);
    return fromMat(textOnly);
  });

/**
 * Mark each printed text line as print from edge to edge, so a label that the scan leaves a few
 * pixels off is erased whole instead of leaving letter edges for the reader to read.
 */
export const coverPrintedText = (
  printedInk: Raster,
  printedTextBoxes: readonly BoundingBox[],
): Raster => {
  const covered = { ...printedInk, data: printedInk.data.slice() };
  printedTextBoxes.forEach((textBox) => fillBox(covered, textBox, PRINTED_INK_MARGIN_PX));
  return covered;
};

const fillBox = (mask: Raster, area: BoundingBox, margin: number): void => {
  const top = Math.max(area.y - margin, 0);
  const bottom = Math.min(bottomEdge(area) + margin, mask.height);
  const left = Math.max(area.x - margin, 0);
  const right = Math.min(rightEdge(area) + margin, mask.width);
  for (let row = top; row < bottom; row += 1) {
    mask.data.fill(MAX_VALUE, row * mask.width + left, row * mask.width + Math.max(right, left));
  }
};

/** Keep only what was written on the form, by whitening where the blank form has print. */
export const erasePrintedInk = (filledCrop: Raster, printedInkCrop: Raster): Raster => {
  const { channels } = filledCrop;
  const handwritingOnly = filledCrop.data.slice();
  printedInkCrop.data.forEach((printedValue, pixelIndex) => {
    if (printedValue > 0) {
      handwritingOnly.fill(WHITE, pixelIndex * channels, (pixelIndex + 1) * channels);
    }
  });
  return { ...filledCrop, data: handwritingOnly };
};

/**
 * Keep only what was written on the form. Printed text and marks are whitened whole with their
 * margin, but along a printed line only the line as scanned is whitened, so writing that touches
 * or crosses a line keeps its strokes.
 */
export const eraseFormPrint = (
  filledCrop: Raster,
  { printedMarksCrop, printedLineMarginCrop }: PrintToErase,
): Raster => {
  if (isEmptyRaster(filledCrop)) {
    return filledCrop;
  }
  const printToErase = withMatScope((track) => {
    const marks = toMat(printedMarksCrop, track);
    const lineMargin = toMat(printedLineMarginCrop, track);
    const filledInk = findInk(filledCrop, track);
    const scannedLines = findScannedLines(filledInk, lineMargin, track);
    const inkLeft = track(new cv.Mat());
    cv.subtract(filledInk, scannedLines, inkLeft);
    cv.subtract(inkLeft, marks, inkLeft);
    const writing = keepWritingReachingOutOfLineMargin(inkLeft, lineMargin, track);
    const keptInLineMargin = track(new cv.Mat());
    cv.bitwise_or(
      widenBy(writing, SCANNED_LINE_EDGE_PX, track),
      findLineCrossings(writing, scannedLines, track),
      keptInLineMargin,
    );
    const erasedInLineMargin = track(new cv.Mat());
    cv.subtract(lineMargin, keptInLineMargin, erasedInLineMargin);
    const toErase = track(new cv.Mat());
    cv.bitwise_or(marks, erasedInLineMargin, toErase);
    return fromMat(toErase);
  });
  return erasePrintedInk(filledCrop, printToErase);
};

/**
 * The ink left once print is taken out that is writing touching a line: blobs reaching well out of
 * the lines' margin. A blob that runs into the crop's edge comes from beyond the field, such as
 * the next field's writing.
 */
const keepWritingReachingOutOfLineMargin = (
  inkLeft: Mat,
  lineMargin: Mat,
  track: TrackMat,
): Mat => {
  const { stats, labels } = findLabelledComponents(inkLeft, track);
  const pixelsOutsideMargin = new Array<number>(stats.length).fill(0);
  labels.forEach((label, pixelIndex) => {
    if (label > 0 && lineMargin.data[pixelIndex] === 0) {
      pixelsOutsideMargin[label] = (pixelsOutsideMargin[label] ?? 0) + 1;
    }
  });
  const isKept = stats.map(
    (blob, label) =>
      label > 0 &&
      (pixelsOutsideMargin[label] ?? 0) >= MIN_WRITING_OUTSIDE_LINE_MARGIN_PX &&
      !touchesEdge(blob, inkLeft),
  );
  const writing = track(cv.Mat.zeros(inkLeft.rows, inkLeft.cols, cv.CV_8U));
  labels.forEach((label, pixelIndex) => {
    if (isKept[label] === true) {
      writing.data[pixelIndex] = MAX_VALUE;
    }
  });
  return writing;
};

const touchesEdge = (blob: ComponentStats, image: Mat): boolean =>
  blob.x === 0 ||
  blob.y === 0 ||
  blob.x + blob.width === image.cols ||
  blob.y + blob.height === image.rows;

/** The printed lines as they came out in the scan: long straight ink in the lines' margin. */
const findScannedLines = (filledInk: Mat, lineMargin: Mat, track: TrackMat): Mat => {
  const inkInMargin = track(new cv.Mat());
  cv.bitwise_and(filledInk, lineMargin, inkInMargin);
  const lines = track(new cv.Mat());
  cv.bitwise_or(
    openWithLine(inkInMargin, MIN_SCANNED_LINE_RUN_PX, 1, track),
    openWithLine(inkInMargin, 1, MIN_SCANNED_LINE_RUN_PX, track),
    lines,
  );
  return widenBy(lines, SCANNED_LINE_EDGE_PX, track);
};

/** The parts of a scanned line that writing crosses, with writing on both sides of it. */
const findLineCrossings = (writing: Mat, scannedLines: Mat, track: TrackMat): Mat => {
  const joined = track(new cv.Mat());
  cv.bitwise_or(
    closeWithLine(writing, 1, MAX_LINE_CROSSING_GAP_PX, track),
    closeWithLine(writing, MAX_LINE_CROSSING_GAP_PX, 1, track),
    joined,
  );
  const crossings = track(new cv.Mat());
  cv.bitwise_and(joined, scannedLines, crossings);
  return crossings;
};

const closeWithLine = (inkMask: Mat, width: number, height: number, track: TrackMat): Mat => {
  const closed = track(new cv.Mat());
  const kernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(width, height)));
  cv.morphologyEx(inkMask, closed, cv.MORPH_CLOSE, kernel);
  return closed;
};

export const findInk = (image: Raster, track: TrackMat): Mat => {
  const ink = track(new cv.Mat());
  cv.adaptiveThreshold(
    toMat(toGrayscale(image), track),
    ink,
    MAX_VALUE,
    cv.ADAPTIVE_THRESH_GAUSSIAN_C,
    cv.THRESH_BINARY_INV,
    ADAPTIVE_BLOCK_SIZE,
    ADAPTIVE_OFFSET,
  );
  return ink;
};

export const openWithLine = (inkMask: Mat, width: number, height: number, track: TrackMat): Mat => {
  const opened = track(new cv.Mat());
  const kernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(width, height)));
  cv.morphologyEx(inkMask, opened, cv.MORPH_OPEN, kernel);
  return opened;
};

const findRules = (inkMask: Mat, track: TrackMat): Mat => {
  const horizontalLength = Math.max(
    Math.floor(inkMask.cols / RULE_HORIZONTAL_FRACTION),
    MIN_RULE_LENGTH_PX,
  );
  const verticalLength = Math.max(
    Math.floor(inkMask.rows / RULE_VERTICAL_FRACTION),
    MIN_RULE_LENGTH_PX,
  );
  const rules = track(new cv.Mat());
  cv.bitwise_or(
    openWithLine(inkMask, horizontalLength, 1, track),
    openWithLine(inkMask, 1, verticalLength, track),
    rules,
  );
  const widenedRules = track(new cv.Mat());
  const kernel = track(cv.Mat.ones(RULE_DILATION_PX, RULE_DILATION_PX, cv.CV_8U));
  cv.dilate(rules, widenedRules, kernel);
  return widenedRules;
};

export const hasAddedInk = (filledCrop: Raster, blankCrop: Raster): boolean =>
  isAboutACharacter(countWrittenInk(filledCrop) - countWrittenInk(blankCrop), filledCrop.height);

/** Whether anything is left once the blank form's print is erased: what the reader would see. */
export const hasWritingLeft = (erasedCrop: Raster): boolean =>
  isAboutACharacter(countWrittenInk(erasedCrop), erasedCrop.height);

const isAboutACharacter = (inkPixels: number, cropHeight: number): boolean => {
  if (cropHeight === 0) {
    return false;
  }
  return inkPixels / (cropHeight * cropHeight) > MIN_ADDED_INK_PER_CHARACTER_AREA;
};
