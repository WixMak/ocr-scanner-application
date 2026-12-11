import type { Mat } from '@techstark/opencv-js';
import { bottomEdge, createBoundingBox, isSameBox, rightEdge } from '../shared/boundingBox.js';
import { findLabelledComponents, readComponentStats } from '../shared/components.js';
import { cv } from '../shared/openCv.js';
import { enclosingBox, toGrayscale } from '../pages/page.js';
import {
  countNonZero,
  countNonZeroPerRow,
  fromMat,
  meanValue,
  sliceRaster,
  toMat,
  withMatScope,
  type Raster,
  type TrackMat,
} from '../shared/raster.js';
import { stripFillCharacters, stripTrailingCharacters } from '../reading/textNormalisation.js';
import type { TextLine } from '../reading/types.js';
import { FIELD_LABEL_MAX_LENGTH, type BoundingBox, type FieldType } from '../shared/schemas.js';
import { maxBy, minBy, pairwise, sortedBy } from '../shared/ordering.js';
import { roundHalfToEven } from '../shared/rounding.js';
import { displayWidth } from './displayWidth.js';

const LABEL_SUFFIXES = [':', '：'] as const;
const ADAPTIVE_BLOCK_SIZE = 31;
const ADAPTIVE_OFFSET = 15;
const HORIZONTAL_KERNEL_PAGE_FRACTION = 40;
const VERTICAL_KERNEL_PAGE_FRACTION = 60;
const MIN_KERNEL_LENGTH_PX = 15;
const MAX_RULE_THICKNESS_PX = 10;
const MIN_UNDERLINE_WIDTH_PX = 80;
const MIN_SLOT_WIDTH_PX = 60;
const MIN_CELL_WIDTH_PX = 60;
const MIN_CELL_HEIGHT_PX = 24;
const MAX_CELL_PAGE_AREA_FRACTION = 0.5;
const MAX_LABEL_TO_UNDERLINE_GAP_PX = 200;
const SLOT_GAP_PX = 6;
const CELL_BORDER_INSET_PX = 4;
export const PAGE_MARGIN_PX = 40;
const UNDERLINE_SLOT_HEIGHT_RATIO = 1.8;
const SPACE_SLOT_PADDING_RATIO = 0.4;
const SAME_ROW_OVERLAP_RATIO = 0.5;
const DUPLICATE_SLOT_OVERLAP_RATIO = 0.5;
const SECTION_DIVIDER_PAGE_WIDTH_FRACTION = 0.85;
const MAX_DASH_LENGTH_PX = 15;
const MAX_DASH_THICKNESS_PX = 4;
const MAX_DASH_GAP_PX = 10;
const MIN_CHECKBOX_SIDE_PX = 20;
const MAX_CHECKBOX_SIDE_PX = 60;
const MAX_CHECKBOX_SIDE_DIFFERENCE_RATIO = 0.2;
const MAX_CHECKBOX_INK_FILL_RATIO = 0.5;
const MAX_CHECKBOX_LABEL_GAP_PX = 40;
const MAX_CHECKBOX_LABEL_HEIGHT_RATIO = 1.5;
const MAX_BLANK_AREA_INK_FRACTION = 0.05;
export const MIN_ANSWER_SPACE_HEIGHT_PX = 60;
const MAX_BLANK_ROW_INK_FRACTION = 0.01;
const MAX_SQUARE_SNAP_DISTANCE_PX = 60;
const TEXT_JOIN_GAP_PX = 21;
const TEXT_JOIN_LINE_GAP_PX = 3;
const MIN_TEXT_HEIGHT_PX = 8;
const MAX_TEXT_HEIGHT_PX = 60;
export const MIN_TICK_BOX_CLEARANCE_PX = 8;
const MIN_TICK_BOX_LABEL_GAP_PX = 4;
const MIN_TICK_BOX_LEFT_CLEARANCE_PX = 16;
const MIN_TICK_BOX_TO_TEXT_HEIGHT_RATIO = 1.25;
export const MAX_LABEL_ABOVE_BOX_GAP_PX = 20;
const MAX_QUESTION_ABOVE_OPTIONS_GAP_PX = 60;
const MAX_STACKED_LABEL_LINE_GAP_PX = 10;
const MAX_STACKED_LABEL_INDENT_PX = 10;
const LINE_END_ALIGNMENT_PX = 20;
const TABLE_CELL_ALIGNMENT_PX = 8;
const MIN_TABLE_ANSWER_ROWS = 2;
const DARK_GRAY_LEVEL = 128;
const MIN_WRITING_HEIGHT_PX = 24;
const WRITING_SLOT_HEIGHT_PX = 42;
const MIN_CHARACTER_BOX_WIDTH_PX = 20;
const MAX_CHARACTER_BOX_HEIGHT_PX = 80;
const MIN_CHARACTER_BOXES_PER_ANSWER = 2;
const MIN_COMB_TICK_HEIGHT_PX = 20;
const MIN_SPACE_BELOW_TO_ABOVE_LABEL_RATIO = 2;
const MAX_VALUE = 255;
const ENCLOSED_RULE_CLOSING_PX = 3;

export type DetectedOption = {
  label: string;
  box: BoundingBox;
  labelBox: BoundingBox | null;
};

export type DetectedSlot = {
  label: string;
  box: BoundingBox;
  fieldType: FieldType | null;
  options: readonly DetectedOption[];
  labelBox: BoundingBox | null;
};

export type BlankFormFieldDetector = {
  detectFields: (image: Raster) => DetectedSlot[];
};

type SlotDetails = Partial<Omit<DetectedSlot, 'label' | 'box'>>;

export const createDetectedSlot = (
  label: string,
  box: BoundingBox,
  details: SlotDetails = {},
): DetectedSlot => ({
  label,
  box,
  fieldType: details.fieldType ?? null,
  options: details.options ?? [],
  labelBox: details.labelBox ?? null,
});

/** Finds fields from the page's ruling alone; the person names each field in the editor. */
export const openCvFieldDetector: BlankFormFieldDetector = {
  detectFields: (image) => detectFieldSlots(image, findPrintedTextLines(image)),
};

const box = (x: number, y: number, width: number, height: number): BoundingBox =>
  createBoundingBox({ x, y, width, height });

export const toLabel = (text: string): string => {
  const withoutFill = stripFillCharacters(text);
  const label = stripTrailingCharacters(withoutFill, LABEL_SUFFIXES.join('')).trim();
  return Array.from(label).slice(0, FIELD_LABEL_MAX_LENGTH).join('');
};

export type LabelCandidate = {
  label: string;
  hasColon: boolean;
  line: TextLine;
  textEndX: number;
};

type PageRules = {
  underlines: BoundingBox[];
  cells: BoundingBox[];
  characterBoxes: BoundingBox[];
  squareOutlines: BoundingBox[];
  nonRuleInk: Raster;
};

type AnalysedPage = {
  gray: Raster;
  rules: PageRules;
};

// Detection reads a page's ruling three times (text lines, slots, refinement); finding it is
// most of the work, so each page is analysed once.
const analysedPages = new WeakMap<Raster, AnalysedPage>();

const analysePage = (image: Raster): AnalysedPage => {
  const cached = analysedPages.get(image);
  if (cached !== undefined) {
    return cached;
  }
  const gray = toGrayscale(image);
  const analysed = { gray, rules: findPageRules(gray) };
  analysedPages.set(image, analysed);
  return analysed;
};

/** Paper enclosed by ruling that is big enough to write in, such as table cells and boxes. */
export const findRuledCells = (image: Raster): BoundingBox[] => analysePage(image).rules.cells;

/** Pair each printed label on a blank form with the empty area where its answer goes. */
export const detectFieldSlots = (image: Raster, textLines: TextLine[]): DetectedSlot[] => {
  const { width: pageWidth, height: pageHeight } = image;
  const { gray, rules } = analysePage(image);
  const tickBoxes = findTickBoxOptions(rules.squareOutlines, textLines);
  const checkboxes = tickBoxes.map((tickBox) => tickBox.box);
  const slots = findTableColumnSlots(rules.cells, textLines);
  const columnHeadings = slots.flatMap((slot) => (slot.labelBox === null ? [] : [slot.labelBox]));
  const takenBoxes = [...checkboxes, ...slots.map((slot) => slot.box)];
  const writeOnLines = rules.underlines.filter(
    (underline) => !isCellBorder(underline, rules.cells) && !isEdgeOfDarkBar(underline, gray),
  );
  const usedLabelBoxes: BoundingBox[] = [];
  for (const line of sortedBy(textLines, (textLine) => [textLine.box.y, textLine.box.x])) {
    const isColumnHeading = findContainingCell(line.box, columnHeadings) !== null;
    const isBannerHeading = isDarkArea(line.box, gray);
    if (isColumnHeading || isBannerHeading) {
      continue;
    }
    if (isHintOnWriteOnLine(line.box, writeOnLines)) {
      continue;
    }
    const candidate = parseLabelCandidate(line);
    if (candidate === null) {
      continue;
    }
    const slotBox = findSlotBox(candidate, rules, textLines, { checkboxes, pageWidth });
    if (slotBox === null || overlapsExisting(slotBox, takenBoxes)) {
      continue;
    }
    const clippedBox = clipToPage(slotBox, pageWidth, pageHeight);
    const labelBox = joinStackedLineAbove(line, textLines, usedLabelBoxes);
    slots.push(createDetectedSlot(candidate.label, clippedBox, { labelBox }));
    takenBoxes.push(clippedBox);
    usedLabelBoxes.push(line.box);
  }
  const characterSlots = findCharacterBoxSlots(rules, textLines, takenBoxes);
  takenBoxes.push(...characterSlots.map((slot) => slot.box));
  const lineSlots = findUnclaimedLineSlots(rules, writeOnLines, textLines, { gray, takenBoxes });
  slots.push(...characterSlots, ...lineSlots);
  slots.push(...groupTickBoxesIntoChoices(tickBoxes, rules.cells, textLines));
  return sortedBy(slots, (slot) => [slot.box.y, slot.box.x]);
};

/** A run of adjoining empty one-character boxes holds one answer, such as a percentage. */
const findCharacterBoxSlots = (
  rules: PageRules,
  textLines: TextLine[],
  takenBoxes: BoundingBox[],
): DetectedSlot[] => {
  const slots: DetectedSlot[] = [];
  for (const row of groupIntoRows(rules.characterBoxes, boxItself)) {
    for (const run of splitIntoEmptyRuns(row, rules.nonRuleInk)) {
      const answerBox = enclosingBox(run);
      const isTooShort = run.length < MIN_CHARACTER_BOXES_PER_ANSWER;
      if (isTooShort || overlapsExisting(answerBox, takenBoxes)) {
        continue;
      }
      const labelBox = findLabelBesideOrAbove(answerBox, textLines);
      slots.push(createDetectedSlot('', answerBox, { labelBox }));
    }
  }
  return slots;
};

const boxItself = (item: BoundingBox): BoundingBox => item;

/** Printed boxes, like a "%" sign or a pre-filled total, end a run. */
const splitIntoEmptyRuns = (row: BoundingBox[], nonRuleInk: Raster): BoundingBox[][] => {
  const runs: BoundingBox[][] = [];
  let previous: BoundingBox | null = null;
  for (const characterBox of row) {
    if (!isBlank(insetCell(characterBox), nonRuleInk)) {
      previous = null;
      continue;
    }
    const currentRun = runs.at(-1);
    if (previous !== null && currentRun !== undefined && adjoins(previous, characterBox)) {
      currentRun.push(characterBox);
    } else {
      runs.push([characterBox]);
    }
    previous = characterBox;
  }
  return runs;
};

const adjoins = (leftBox: BoundingBox, rightBox: BoundingBox): boolean => {
  const isNextTo = rightBox.x - rightEdge(leftBox) <= TABLE_CELL_ALIGNMENT_PX;
  const isSameHeight = Math.abs(rightBox.height - leftBox.height) <= TABLE_CELL_ALIGNMENT_PX;
  return isNextTo && isSameHeight;
};

/**
 * An empty write-on line no label claimed is still an answer: a second number on the same
 * row, or a line printed under its question.
 */
const findUnclaimedLineSlots = (
  rules: PageRules,
  writeOnLines: BoundingBox[],
  textLines: TextLine[],
  { gray, takenBoxes }: { gray: Raster; takenBoxes: BoundingBox[] },
): DetectedSlot[] => {
  const slots: DetectedSlot[] = [];
  for (const line of sortedBy(writeOnLines, (underline) => [underline.y, underline.x])) {
    if (isRuleOverHeading(line, textLines)) {
      continue;
    }
    const top = topBelowLineAbove(line, line.y - WRITING_SLOT_HEIGHT_PX, rules.underlines);
    const space = box(line.x, top, line.width, bottomEdge(line) - top);
    const slotBox = belowPrintedText(space, textLines, rules.underlines, null);
    if (slotBox === null || !isOpenPaper(slotBox, rules.nonRuleInk, gray)) {
      continue;
    }
    if (overlapsExisting(slotBox, [...takenBoxes, ...slots.map((slot) => slot.box)])) {
      continue;
    }
    const labelBox = findLabelBesideOrAbove(slotBox, textLines);
    slots.push(createDetectedSlot('', slotBox, { labelBox }));
  }
  return slots;
};

const sliceBox = (raster: Raster, area: BoundingBox): Raster =>
  sliceRaster(
    raster,
    { top: area.y, bottom: bottomEdge(area) },
    { left: area.x, right: rightEdge(area) },
  );

/**
 * Blank paper apart from comb ticks: underlined words and banner edges have ink or black
 * above them.
 */
const isOpenPaper = (area: BoundingBox, nonRuleInk: Raster, gray: Raster): boolean => {
  if (isDarkArea(area, gray)) {
    return false;
  }
  const ink = sliceBox(nonRuleInk, area);
  const inkWithoutTicks = withMatScope((track) => {
    const inkMat = toMat(ink, track);
    const combTicks = morphology(inkMat, cv.MORPH_OPEN, [1, MIN_COMB_TICK_HEIGHT_PX], track);
    const remaining = track(new cv.Mat());
    cv.subtract(inkMat, combTicks, remaining);
    return cv.countNonZero(remaining);
  });
  return inkWithoutTicks <= ink.width * ink.height * MAX_BLANK_AREA_INK_FRACTION;
};

/** Text printed right under a line and nearly as wide is a heading ruled off above it. */
const isRuleOverHeading = (line: BoundingBox, textLines: TextLine[]): boolean =>
  textLines.some(
    (text) =>
      Math.abs(text.box.x - line.x) <= LINE_END_ALIGNMENT_PX &&
      text.box.y - bottomEdge(line) >= 0 &&
      text.box.y - bottomEdge(line) <= text.box.height &&
      rightEdge(line) - rightEdge(text.box) < MIN_SLOT_WIDTH_PX,
  );

/** The text just before the answer on its row names it, or else the text just above it. */
const findLabelBesideOrAbove = (
  answerBox: BoundingBox,
  textLines: TextLine[],
): BoundingBox | null => {
  const before = textLines
    .map((line) => line.box)
    .filter((lineBox) => shareRow(lineBox, answerBox) && rightEdge(lineBox) <= answerBox.x);
  if (before.length > 0) {
    return maxBy(before, rightEdge) ?? null;
  }
  const above = textLines
    .map((line) => line.box)
    .filter(
      (lineBox) =>
        answerBox.y - bottomEdge(lineBox) >= 0 &&
        answerBox.y - bottomEdge(lineBox) <= WRITING_SLOT_HEIGHT_PX &&
        lineBox.x < rightEdge(answerBox) &&
        answerBox.x < rightEdge(lineBox),
    );
  return maxBy(above, bottomEdge) ?? null;
};

/**
 * A table's heading cell names the empty rows stacked under it: one field per row.
 * One empty cell under a label is just a box form, which the label rules already handle.
 */
const findTableColumnSlots = (cells: BoundingBox[], textLines: TextLine[]): DetectedSlot[] => {
  const slots: DetectedSlot[] = [];
  for (const headingCell of cells) {
    const headingLines = textLines
      .map((line) => line.box)
      .filter((lineBox) => findContainingCell(lineBox, [headingCell]) !== null);
    const answerCells = findEmptyCellsBelow(headingCell, cells, textLines);
    if (headingLines.length === 0 || answerCells.length < MIN_TABLE_ANSWER_ROWS) {
      continue;
    }
    const headingBox = enclosingBox(headingLines);
    slots.push(
      ...answerCells.map((answerCell) =>
        createDetectedSlot('', insetCell(answerCell), { labelBox: headingBox }),
      ),
    );
  }
  return slots;
};

/** Empty cells within the heading's columns, running down without a gap from the heading. */
const findEmptyCellsBelow = (
  headingCell: BoundingBox,
  cells: BoundingBox[],
  textLines: TextLine[],
): BoundingBox[] => {
  const tolerance = TABLE_CELL_ALIGNMENT_PX;
  const emptyCellsBelow = sortedBy(
    cells.filter(
      (cell) =>
        cell.x >= headingCell.x - tolerance &&
        rightEdge(cell) <= rightEdge(headingCell) + tolerance &&
        cell.y >= bottomEdge(headingCell) - tolerance &&
        sharesAColumnEdge(cell, headingCell) &&
        !containsText(cell, textLines),
    ),
    (cell) => cell.y,
  );
  const stackedCells: BoundingBox[] = [];
  let reachedBottom = bottomEdge(headingCell);
  for (const cell of emptyCellsBelow) {
    if (cell.y - reachedBottom > tolerance) {
      break;
    }
    stackedCells.push(cell);
    reachedBottom = Math.max(reachedBottom, bottomEdge(cell));
  }
  return stackedCells;
};

/** A heading may also span a narrow row-label column, but not a whole page section. */
const sharesAColumnEdge = (cell: BoundingBox, headingCell: BoundingBox): boolean => {
  const tolerance = TABLE_CELL_ALIGNMENT_PX;
  const isEdgeAligned =
    Math.abs(cell.x - headingCell.x) <= tolerance ||
    Math.abs(rightEdge(cell) - rightEdge(headingCell)) <= tolerance;
  return isEdgeAligned && cell.width * 2 >= headingCell.width;
};

/** A line edging a box that already holds print belongs to that printed panel. */
const isEdgeOfABoxNotWrittenOn = (underline: BoundingBox, rules: PageRules): boolean =>
  rules.cells.some((cell) => isEdgedBy(cell, underline) && !isBlank(cell, rules.nonRuleInk));

/** A border lies just outside the paper it closes; a comb's base inside a box does not. */
const isEdgedBy = (cell: BoundingBox, underline: BoundingBox): boolean => {
  const overlapsColumns = cell.x < rightEdge(underline) && underline.x < rightEdge(cell);
  const isTopEdge = isJustBeyond(cell.y - bottomEdge(underline));
  const isBottomEdge = isJustBeyond(underline.y - bottomEdge(cell));
  return overlapsColumns && (isTopEdge || isBottomEdge);
};

const isJustBeyond = (distanceOutward: number): boolean =>
  -CELL_BORDER_INSET_PX <= distanceOutward && distanceOutward <= TABLE_CELL_ALIGNMENT_PX;

/**
 * Heading bars are black; their top or bottom edge, broken up by white lettering, is no
 * write-on line.
 */
const isEdgeOfDarkBar = (underline: BoundingBox, gray: Raster): boolean => {
  const band = MAX_RULE_THICKNESS_PX;
  const below = box(underline.x, bottomEdge(underline), underline.width, band);
  const aboveTop = Math.max(underline.y - band, 0);
  const above = box(underline.x, aboveTop, underline.width, band);
  return isDarkArea(below, gray) || isDarkArea(above, gray);
};

const isCellBorder = (underline: BoundingBox, cells: BoundingBox[]): boolean =>
  cells.some((cell) => isEdgedBy(cell, underline));

/**
 * Separators and format hints such as "/" or "DD / MM / YYYY" sit on or under the write-on
 * line itself, which runs on past them at both ends; a label starts before its line.
 */
const isHintOnWriteOnLine = (textBox: BoundingBox, underlines: BoundingBox[]): boolean =>
  underlines.some(
    (underline) =>
      underline.x < textBox.x - LINE_END_ALIGNMENT_PX &&
      rightEdge(underline) > rightEdge(textBox) + LINE_END_ALIGNMENT_PX &&
      textBox.y - Math.floor(textBox.height / 2) <= underline.y &&
      underline.y <= bottomEdge(textBox) + SLOT_GAP_PX,
  );

/** Bilingual labels print English above Chinese; the field's line is beside the lower one. */
const joinStackedLineAbove = (
  line: TextLine,
  textLines: TextLine[],
  usedLabelBoxes: BoundingBox[],
): BoundingBox => {
  const stackedAbove = textLines
    .map((other) => other.box)
    .filter(
      (otherBox) =>
        !usedLabelBoxes.some((used) => isSameBox(used, otherBox)) &&
        Math.abs(otherBox.x - line.box.x) <= MAX_STACKED_LABEL_INDENT_PX &&
        line.box.y - bottomEdge(otherBox) >= 0 &&
        line.box.y - bottomEdge(otherBox) <= MAX_STACKED_LABEL_LINE_GAP_PX,
    );
  const [nearestAbove] = stackedAbove;
  if (nearestAbove === undefined) {
    return line.box;
  }
  return enclosingBox([nearestAbove, line.box]);
};

/**
 * Fit loosely placed boxes onto the form's own ruling: empty cell space and tick squares. A field
 * alone in its cell then takes the whole cell.
 */
export const refineDetectedSlots = (image: Raster, slots: DetectedSlot[]): DetectedSlot[] => {
  const { rules } = analysePage(image);
  const refinedSlots = slots.map((slot) => refineSlot(slot, rules));
  return refinedSlots.map((slot) => fillOwnCell(slot, refinedSlots, rules.cells));
};

/**
 * Handwriting can go anywhere inside the box, so the field reads it border to border, label
 * and all; extraction erases the printed label before reading. A cell holding several fields
 * keeps each field's own part of it.
 */
const fillOwnCell = (
  slot: DetectedSlot,
  slots: readonly DetectedSlot[],
  cells: BoundingBox[],
): DetectedSlot => {
  if (slot.options.length > 0) {
    return slot;
  }
  const cell = findContainingCell(slot.box, cells);
  if (cell === null) {
    return slot;
  }
  const sharesCell = slots.some(
    (other) => other !== slot && findContainingCell(other.box, [cell]) !== null,
  );
  return sharesCell ? slot : { ...slot, box: cell };
};

const refineSlot = (slot: DetectedSlot, rules: PageRules): DetectedSlot => {
  if (slot.options.length > 0) {
    const options = snapOptionsToSquares(slot.options, rules.squareOutlines);
    return { ...slot, options, box: enclosingBox(options.map((option) => option.box)) };
  }
  const answerSpace = findAnswerSpaceInCell(slot.box, rules);
  if (answerSpace === null) {
    return slot;
  }
  return { ...slot, box: answerSpace };
};

/** Signature and date cells print the label at the top and leave the space below it empty. */
const findAnswerSpaceInCell = (labelBox: BoundingBox, rules: PageRules): BoundingBox | null => {
  const cell = findContainingCell(labelBox, rules.cells);
  if (cell === null) {
    return null;
  }
  const top = Math.max(bottomEdge(labelBox), cell.y + CELL_BORDER_INSET_PX);
  return findBlankSpaceInCell(cell, rules, top);
};

/** Signature boxes often print their label just above the box, starting at its left edge. */
const findAnswerSpaceInBoxBelow = (
  labelBox: BoundingBox,
  rules: PageRules,
): BoundingBox | null => {
  const boxBelow = rules.cells.find(
    (cell) =>
      cell.y - bottomEdge(labelBox) >= 0 &&
      cell.y - bottomEdge(labelBox) <= MAX_LABEL_ABOVE_BOX_GAP_PX &&
      cell.x - LINE_END_ALIGNMENT_PX <= labelBox.x &&
      labelBox.x <= rightEdge(cell),
  );
  if (boxBelow === undefined) {
    return null;
  }
  return findBlankSpaceInCell(boxBelow, rules, boxBelow.y + CELL_BORDER_INSET_PX);
};

const findBlankSpaceInCell = (
  cell: BoundingBox,
  rules: PageRules,
  top: number,
): BoundingBox | null => {
  const left = cell.x + CELL_BORDER_INSET_PX;
  const right = rightEdge(cell) - CELL_BORDER_INSET_PX;
  const bottom = bottomEdge(cell) - CELL_BORDER_INSET_PX;
  if (bottom - top < MIN_ANSWER_SPACE_HEIGHT_PX) {
    return null;
  }
  const area = sliceRaster(rules.nonRuleInk, { top, bottom }, { left, right });
  const band = findTallestBlankBand(area);
  if (band.height < MIN_ANSWER_SPACE_HEIGHT_PX) {
    return null;
  }
  return box(left, top + band.top, right - left, band.height);
};

/** The top row and height of the tallest run of rows with no printed ink. */
const findTallestBlankBand = (area: Raster): { top: number; height: number } => {
  const maxInkPerRow = area.width * MAX_BLANK_ROW_INK_FRACTION;
  let tallest = { top: 0, height: 0 };
  let runTop = 0;
  countNonZeroPerRow(area).forEach((inkCount, row) => {
    if (inkCount > maxInkPerRow) {
      runTop = row + 1;
      return;
    }
    const runHeight = row + 1 - runTop;
    if (runHeight > tallest.height) {
      tallest = { top: runTop, height: runHeight };
    }
  });
  return tallest;
};

const snapOptionsToSquares = (
  options: readonly DetectedOption[],
  squares: BoundingBox[],
): DetectedOption[] => {
  const unusedSquares = [...squares];
  return options.map((option) => {
    const square = findNearestSquare(option.box, unusedSquares);
    if (square === null) {
      return option;
    }
    unusedSquares.splice(
      unusedSquares.findIndex((unused) => isSameBox(unused, square)),
      1,
    );
    return { ...option, box: square };
  });
};

const findNearestSquare = (optionBox: BoundingBox, squares: BoundingBox[]): BoundingBox | null => {
  const nearby = squares.filter(
    (square) => squareDistance(square, optionBox) <= MAX_SQUARE_SNAP_DISTANCE_PX,
  );
  return minBy(nearby, (square) => squareDistance(square, optionBox)) ?? null;
};

/** Distance from the square's centre to the nearest edge of the box (0 when inside it). */
const squareDistance = (square: BoundingBox, target: BoundingBox): number => {
  const centreX = square.x + square.width / 2;
  const centreY = square.y + square.height / 2;
  const horizontalGap = Math.max(target.x - centreX, 0, centreX - rightEdge(target));
  const verticalGap = Math.max(target.y - centreY, 0, centreY - bottomEdge(target));
  return Math.hypot(horizontalGap, verticalGap);
};

const blankOutBox = (raster: Raster, area: BoundingBox): void => {
  const top = Math.max(area.y, 0);
  const bottom = Math.min(bottomEdge(area), raster.height);
  const left = Math.max(area.x, 0);
  const right = Math.min(rightEdge(area), raster.width);
  for (let row = top; row < bottom; row += 1) {
    raster.data.fill(0, row * raster.width + left, row * raster.width + Math.max(right, left));
  }
};

/** Join printed marks into line boxes; the text itself stays unread, so it is empty. */
export const findPrintedTextLines = (image: Raster): TextLine[] => {
  const { rules } = analysePage(image);
  const textInk: Raster = { ...rules.nonRuleInk, data: rules.nonRuleInk.data.slice() };
  rules.squareOutlines.forEach((square) => blankOutBox(textInk, square));
  const regions = withMatScope((track) => {
    const joinSize: [number, number] = [TEXT_JOIN_GAP_PX, TEXT_JOIN_LINE_GAP_PX];
    const joined = morphology(toMat(textInk, track), cv.MORPH_CLOSE, joinSize, track);
    return readComponentStats(joined, track);
  });
  return regions
    .slice(1)
    .filter((region) => isTextLineSized(region.width, region.height))
    .map((region) => ({
      text: '',
      confidence: 0,
      box: box(region.x, region.y, region.width, region.height),
    }));
};

/** Leftover comb ticks are thin strokes; logos and QR codes are taller than a text line. */
const isTextLineSized = (width: number, height: number): boolean => {
  const isWiderThanARule = width > MAX_RULE_THICKNESS_PX;
  return isWiderThanARule && MIN_TEXT_HEIGHT_PX <= height && height <= MAX_TEXT_HEIGHT_PX;
};

/** A tick box is a small empty square with its option text printed just to the right. */
const findTickBoxOptions = (
  squareOutlines: BoundingBox[],
  textLines: TextLine[],
): DetectedOption[] => {
  const options: DetectedOption[] = [];
  const textBoxes = textLines.map((line) => line.box);
  for (const square of squareOutlines) {
    if (findContainingCell(square, textBoxes) !== null) {
      continue;
    }
    const labelLine = findCheckboxLabelLine(square, textLines);
    if (labelLine === null) {
      continue;
    }
    const candidate = parseLabelCandidate(labelLine);
    if (candidate === null) {
      continue;
    }
    options.push({ label: candidate.label, box: square, labelBox: labelLine.box });
  }
  return options;
};

/** Tick boxes in the same table cell answer one question, so they form one choice field. */
const groupTickBoxesIntoChoices = (
  tickBoxes: DetectedOption[],
  cells: BoundingBox[],
  textLines: TextLine[],
): DetectedSlot[] => {
  const optionsByCell = new Map<number, DetectedOption[]>();
  const loneTickBoxes: DetectedOption[] = [];
  for (const tickBox of tickBoxes) {
    const cell = findContainingCell(tickBox.box, cells);
    if (cell === null) {
      loneTickBoxes.push(tickBox);
      continue;
    }
    const cellIndex = cells.findIndex((candidate) => isSameBox(candidate, cell));
    optionsByCell.set(cellIndex, [...(optionsByCell.get(cellIndex) ?? []), tickBox]);
  }
  const choices = [...optionsByCell].map(([cellIndex, options]) => {
    const cell = cells[cellIndex];
    const questionLine = cell === undefined ? null : findQuestionLine(cell, options, textLines);
    return toChoiceSlot(options, questionLine);
  });
  const openPageChoices = groupOpenPageTickBoxes(loneTickBoxes, textLines).map((options) =>
    toOpenPageChoiceSlot(options, textLines),
  );
  return [...choices, ...openPageChoices];
};

const toOpenPageChoiceSlot = (options: DetectedOption[], textLines: TextLine[]): DetectedSlot => {
  const questionLine = findOpenPageQuestionLine(options, textLines);
  const choice = toChoiceSlot(options, questionLine);
  if (questionLine === null) {
    return choice;
  }
  const questionBox = joinStackedLineAbove(questionLine, textLines, []);
  return { ...choice, labelBox: questionBox };
};

/** Outside tables, one question's tick boxes share a row or are stacked in one column. */
const groupOpenPageTickBoxes = (
  tickBoxes: DetectedOption[],
  textLines: TextLine[],
): DetectedOption[][] => {
  const groups: DetectedOption[][] = [];
  for (const row of groupIntoRows(tickBoxes, boxOfOption)) {
    const lastGroup = groups.at(-1);
    if (lastGroup !== undefined && continuesStackedList(lastGroup, row, textLines)) {
      lastGroup.push(...row);
      continue;
    }
    groups.push(row);
  }
  return groups;
};

const groupIntoRows = <Item>(items: Item[], boxOf: (item: Item) => BoundingBox): Item[][] => {
  const rows: Item[][] = [];
  for (const item of sortedBy(items, (candidate) => boxOf(candidate).y)) {
    const lastRow = rows.at(-1);
    const firstInRow = lastRow?.[0];
    const isOnLastRow = firstInRow !== undefined && shareRow(boxOf(firstInRow), boxOf(item));
    if (lastRow !== undefined && isOnLastRow) {
      lastRow.push(item);
      continue;
    }
    rows.push([item]);
  }
  return rows.map((row) => sortedBy(row, (item) => boxOf(item).x));
};

const boxOfOption = (option: DetectedOption): BoundingBox => option.box;

/** A lower box in the same column answers the same question unless a new question starts. */
const continuesStackedList = (
  group: DetectedOption[],
  row: DetectedOption[],
  textLines: TextLine[],
): boolean => {
  const firstBox = group[0]?.box;
  const previousBox = group.at(-1)?.box;
  const rowBox = row[0]?.box;
  if (firstBox === undefined || previousBox === undefined || rowBox === undefined) {
    return false;
  }
  const isSameColumn = [firstBox, previousBox].every(
    (columnBox) => Math.abs(rowBox.x - columnBox.x) <= Math.floor(columnBox.width / 2),
  );
  const startsNewQuestion = textLines.some(
    (line) =>
      line.box.x < firstBox.x && bottomEdge(previousBox) <= line.box.y && line.box.y < rowBox.y,
  );
  return row.length === 1 && isSameColumn && !startsNewQuestion;
};

const isOptionLabel = (lineBox: BoundingBox, options: readonly DetectedOption[]): boolean =>
  options.some((option) => option.labelBox !== null && isSameBox(option.labelBox, lineBox));

/** The question is printed to the left of the first tick box, or just above the boxes. */
const findOpenPageQuestionLine = (
  options: DetectedOption[],
  textLines: TextLine[],
): TextLine | null => {
  const firstOption = options[0]?.box;
  if (firstOption === undefined) {
    return null;
  }
  const questionLines = textLines.filter((line) => !isOptionLabel(line.box, options));
  const onSameRow = questionLines.filter(
    (line) => shareRow(line.box, firstOption) && rightEdge(line.box) <= firstOption.x,
  );
  if (onSameRow.length > 0) {
    return maxBy(onSameRow, (line) => rightEdge(line.box)) ?? null;
  }
  const above = questionLines.filter(
    (line) =>
      line.box.x <= rightEdge(firstOption) &&
      firstOption.y - bottomEdge(line.box) >= 0 &&
      firstOption.y - bottomEdge(line.box) <= MAX_QUESTION_ABOVE_OPTIONS_GAP_PX,
  );
  const nearest = maxBy(above, (line) => bottomEdge(line.box));
  if (nearest === undefined) {
    return null;
  }
  const nearestRow = above.filter((line) => shareRow(line.box, nearest.box));
  return maxBy(nearestRow, (line) => line.box.width) ?? null;
};

/** The question is printed above the tick boxes or to the left of the first one. */
const findQuestionLine = (
  cell: BoundingBox,
  options: DetectedOption[],
  textLines: TextLine[],
): TextLine | null => {
  const firstOption = inReadingOrder(options)[0]?.box;
  if (firstOption === undefined) {
    return null;
  }
  const questions = textLines.filter(
    (line) =>
      !isOptionLabel(line.box, options) &&
      findContainingCell(line.box, [cell]) !== null &&
      isBeforeOption(line.box, firstOption),
  );
  return minBy(questions, (line) => [line.box.y, line.box.x]) ?? null;
};

const isBeforeOption = (textBox: BoundingBox, option: BoundingBox): boolean => {
  const isAbove = bottomEdge(textBox) <= option.y;
  const isLeftOnSameRow = shareRow(textBox, option) && rightEdge(textBox) <= option.x;
  return isAbove || isLeftOnSameRow;
};

const toChoiceSlot = (options: DetectedOption[], questionLine: TextLine | null): DetectedSlot => {
  const ordered = inReadingOrder(options);
  const choice = createDetectedSlot(
    '',
    enclosingBox(ordered.map((option) => option.box)),
    { fieldType: 'choice', options: ordered },
  );
  if (questionLine === null) {
    return choice;
  }
  return { ...choice, label: toLabel(questionLine.text), labelBox: questionLine.box };
};

/** Squares on one printed row can sit a pixel apart, so group rows before sorting across. */
const inReadingOrder = (options: DetectedOption[]): DetectedOption[] =>
  groupIntoRows(options, boxOfOption).flat();

const endsWithLabelSuffix = (text: string): boolean =>
  LABEL_SUFFIXES.some((suffix) => text.endsWith(suffix));

export const parseLabelCandidate = (line: TextLine): LabelCandidate | null => {
  if (line.text === '') {
    // Found by shape alone: the user names the field, and no colon can be seen.
    return { label: '', hasColon: false, line, textEndX: rightEdge(line.box) };
  }
  const withoutFill = stripFillCharacters(line.text);
  const hasColon = endsWithLabelSuffix(withoutFill);
  const label = toLabel(line.text);
  if (label === '') {
    return null;
  }
  const textShare = displayWidth(withoutFill) / Math.max(displayWidth(line.text.trim()), 1);
  const textEndX = line.box.x + roundHalfToEven(line.box.width * Math.min(textShare, 1));
  return { label, hasColon, line, textEndX };
};

type KernelSize = readonly [width: number, height: number];

const morphology = (source: Mat, operation: number, size: KernelSize, track: TrackMat): Mat => {
  const output = track(new cv.Mat());
  const kernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(size[0], size[1])));
  cv.morphologyEx(source, output, operation, kernel);
  return output;
};

const combineMasks = (
  combine: (first: Mat, second: Mat, output: Mat) => void,
  first: Mat,
  second: Mat,
  track: TrackMat,
): Mat => {
  const output = track(new cv.Mat());
  combine(first, second, output);
  return output;
};

const invertMask = (mask: Mat, track: TrackMat): Mat => {
  const output = track(new cv.Mat());
  cv.bitwise_not(mask, output);
  return output;
};

const bitwiseOr = (first: Mat, second: Mat, output: Mat): void => {
  cv.bitwise_or(first, second, output);
};

const bitwiseAnd = (first: Mat, second: Mat, output: Mat): void => {
  cv.bitwise_and(first, second, output);
};

export const findPageRules = (gray: Raster): PageRules =>
  withMatScope((track) => {
    const ink = track(new cv.Mat());
    cv.adaptiveThreshold(
      toMat(gray, track),
      ink,
      MAX_VALUE,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY_INV,
      ADAPTIVE_BLOCK_SIZE,
      ADAPTIVE_OFFSET,
    );
    const horizontalLength = Math.max(
      Math.floor(gray.width / HORIZONTAL_KERNEL_PAGE_FRACTION),
      MIN_KERNEL_LENGTH_PX,
    );
    const verticalLength = Math.max(
      Math.floor(gray.height / VERTICAL_KERNEL_PAGE_FRACTION),
      MIN_KERNEL_LENGTH_PX,
    );
    const solidHorizontal = morphology(ink, cv.MORPH_OPEN, [horizontalLength, 1], track);
    const dashedHorizontal = findDashedHorizontalRules(ink, horizontalLength, track);
    const horizontal = combineMasks(bitwiseOr, solidHorizontal, dashedHorizontal, track);
    const vertical = morphology(ink, cv.MORPH_OPEN, [1, verticalLength], track);
    // Dashed lines stop a few pixels short of the borders they meet; join them so boxes close.
    const dashedJoinedToBorders = morphology(
      combineMasks(bitwiseOr, dashedHorizontal, vertical, track),
      cv.MORPH_CLOSE,
      [MAX_DASH_GAP_PX + 1, 1],
      track,
    );
    const ruleMask = combineMasks(bitwiseOr, solidHorizontal, dashedJoinedToBorders, track);
    const nonRuleInkMat = combineMasks(bitwiseAnd, ink, invertMask(ruleMask, track), track);
    const nonRuleInk = fromMat(nonRuleInkMat);
    const enclosedPaper = findEnclosedRegions(ruleMask, track).filter(
      (region) => !isDarkArea(region, gray),
    );
    return {
      underlines: findHorizontalSegments(horizontal, track),
      cells: enclosedPaper.filter(isCellSized),
      characterBoxes: enclosedPaper.filter(isCharacterBoxSized),
      squareOutlines: findSquareOutlines(ink, track).filter((square) =>
        standsApartFromPrintedText(square, nonRuleInk),
      ),
      nonRuleInk,
    };
  });

/** Join rows of short dashes or dots into solid lines so dashed borders close their boxes. */
const findDashedHorizontalRules = (ink: Mat, minLength: number, track: TrackMat): Mat => {
  const { stats, labels } = findLabelledComponents(ink, track);
  const isDash = stats.map(
    (component) =>
      component.width <= MAX_DASH_LENGTH_PX && component.height <= MAX_DASH_THICKNESS_PX,
  );
  const dashPixels = new Uint8Array(labels.length);
  labels.forEach((label, pixelIndex) => {
    if (isDash[label] === true) {
      dashPixels[pixelIndex] = MAX_VALUE;
    }
  });
  const dashMask: Raster = { width: ink.cols, height: ink.rows, channels: 1, data: dashPixels };
  const dashes = toMat(dashMask, track);
  const bridged = morphology(dashes, cv.MORPH_CLOSE, [MAX_DASH_GAP_PX + 1, 1], track);
  return morphology(bridged, cv.MORPH_OPEN, [minLength, 1], track);
};

/** Write-on lines; page-wide lines are section dividers or table borders, not answer lines. */
const findHorizontalSegments = (horizontalMask: Mat, track: TrackMat): BoundingBox[] => {
  const maxUnderlineWidth = horizontalMask.cols * SECTION_DIVIDER_PAGE_WIDTH_FRACTION;
  const contours = track(new cv.MatVector());
  const hierarchy = track(new cv.Mat());
  cv.findContours(horizontalMask, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  const segments: BoundingBox[] = [];
  for (let index = 0; index < contours.size(); index += 1) {
    const { x, y, width, height } = cv.boundingRect(track(contours.get(index)));
    const isLineSized = MIN_UNDERLINE_WIDTH_PX <= width && width < maxUnderlineWidth;
    if (isLineSized && height <= MAX_RULE_THICKNESS_PX) {
      segments.push(box(x, y, width, height));
    }
  }
  return segments;
};

const findSquareOutlines = (ink: Mat, track: TrackMat): BoundingBox[] =>
  readComponentStats(ink, track)
    .slice(1)
    .filter((region) => isCheckboxOutline(region.width, region.height, region.area))
    .map((region) => box(region.x, region.y, region.width, region.height));

/**
 * Square characters such as 口 sit among characters as tall as they are. A tick box has clear
 * space above, below and well to its left, and the option text close to its right is shorter.
 */
const standsApartFromPrintedText = (square: BoundingBox, nonRuleInk: Raster): boolean => {
  const margin = MIN_TICK_BOX_CLEARANCE_PX;
  const top = Math.max(square.y - margin, 0);
  const left = Math.max(square.x - MIN_TICK_BOX_LEFT_CLEARANCE_PX, 0);
  const surroundingInk = countNonZero(
    sliceRaster(
      nonRuleInk,
      { top, bottom: bottomEdge(square) + margin },
      { left, right: rightEdge(square) + MIN_TICK_BOX_LABEL_GAP_PX },
    ),
  );
  const ownInk = countNonZero(sliceBox(nonRuleInk, square));
  if (surroundingInk !== ownInk) {
    return false;
  }
  const textHeight = measureFirstTextRowBeside(square, nonRuleInk);
  return textHeight * MIN_TICK_BOX_TO_TEXT_HEIGHT_RATIO <= square.height;
};

/** Height of the topmost run of inked rows just right of the square, or 0 when there is none. */
const measureFirstTextRowBeside = (square: BoundingBox, nonRuleInk: Raster): number => {
  const margin = MIN_TICK_BOX_CLEARANCE_PX;
  const beside = sliceRaster(
    nonRuleInk,
    { top: Math.max(square.y - margin, 0), bottom: bottomEdge(square) + margin },
    {
      left: rightEdge(square) + MIN_TICK_BOX_LABEL_GAP_PX,
      right: rightEdge(square) + MAX_CHECKBOX_LABEL_GAP_PX,
    },
  );
  const inkedRows = countNonZeroPerRow(beside).flatMap((count, row) => (count > 0 ? [row] : []));
  const firstInkedRow = inkedRows[0];
  if (firstInkedRow === undefined) {
    return 0;
  }
  let firstRunEnd = firstInkedRow;
  for (const row of inkedRows) {
    if (row > firstRunEnd + 1) {
      break;
    }
    firstRunEnd = row;
  }
  return firstRunEnd - firstInkedRow + 1;
};

const isCheckboxOutline = (width: number, height: number, inkArea: number): boolean => {
  const shorterSide = Math.min(width, height);
  const longerSide = Math.max(width, height);
  const isCheckboxSized =
    shorterSide >= MIN_CHECKBOX_SIDE_PX && longerSide <= MAX_CHECKBOX_SIDE_PX;
  const isSquare = longerSide - shorterSide <= longerSide * MAX_CHECKBOX_SIDE_DIFFERENCE_RATIO;
  const isHollow = inkArea <= width * height * MAX_CHECKBOX_INK_FILL_RATIO;
  return isCheckboxSized && isSquare && isHollow;
};

/** Section headings print white on a black bar: no label or answer space sits there. */
const isDarkArea = (area: BoundingBox, gray: Raster): boolean =>
  meanValue(sliceBox(gray, area)) < DARK_GRAY_LEVEL;

/** Paper fully surrounded by ruling, other than the page background itself. */
const findEnclosedRegions = (ruleMask: Mat, track: TrackMat): BoundingBox[] => {
  const pageWidth = ruleMask.cols;
  const pageHeight = ruleMask.rows;
  const closedRules = track(new cv.Mat());
  const kernelSize = ENCLOSED_RULE_CLOSING_PX;
  const kernel = track(cv.Mat.ones(kernelSize, kernelSize, cv.CV_8U));
  cv.dilate(ruleMask, closedRules, kernel);
  const maxArea = pageWidth * pageHeight * MAX_CELL_PAGE_AREA_FRACTION;
  return readComponentStats(invertMask(closedRules, track), track)
    .slice(1)
    .filter((region) => {
      const touchesPageEdge =
        region.x === 0 ||
        region.y === 0 ||
        region.x + region.width >= pageWidth ||
        region.y + region.height >= pageHeight;
      return region.area <= maxArea && !touchesPageEdge;
    })
    .map((region) => box(region.x, region.y, region.width, region.height));
};

const isCellSized = (region: BoundingBox): boolean =>
  region.width >= MIN_CELL_WIDTH_PX && region.height >= MIN_CELL_HEIGHT_PX;

/** Too narrow for a cell, but tall enough to write one character in. */
const isCharacterBoxSized = (region: BoundingBox): boolean => {
  const isCharacterWide =
    MIN_CHARACTER_BOX_WIDTH_PX <= region.width && region.width < MIN_CELL_WIDTH_PX;
  return (
    isCharacterWide &&
    MIN_CELL_HEIGHT_PX <= region.height &&
    region.height <= MAX_CHARACTER_BOX_HEIGHT_PX
  );
};

const findSlotBox = (
  candidate: LabelCandidate,
  rules: PageRules,
  textLines: TextLine[],
  { checkboxes, pageWidth }: { checkboxes: BoundingBox[]; pageWidth: number },
): BoundingBox | null => {
  const labelCell = findContainingCell(candidate.line.box, rules.cells);
  if (labelCell !== null) {
    return findSlotForLabelInCell(candidate, labelCell, rules, textLines, checkboxes);
  }
  const boxBelow = findAnswerSpaceInBoxBelow(candidate.line.box, rules);
  if (boxBelow !== null) {
    return boxBelow;
  }
  const underlineSlot = findUnderlineSlot(candidate, rules.underlines, textLines, rules);
  if (underlineSlot !== null) {
    return underlineSlot;
  }
  const lineAboveSlot = findSlotOnLineAboveLabel(candidate, rules.underlines, textLines);
  if (lineAboveSlot !== null) {
    return lineAboveSlot;
  }
  if (!candidate.hasColon) {
    return null;
  }
  return findTrailingSpaceSlot(candidate, textLines, pageWidth - PAGE_MARGIN_PX);
};

/** Inside a table the cell borders are not answer lines: use the next empty cell instead. */
const findSlotForLabelInCell = (
  candidate: LabelCandidate,
  labelCell: BoundingBox,
  rules: PageRules,
  textLines: TextLine[],
  checkboxes: BoundingBox[],
): BoundingBox | null => {
  const cellSlot = findEmptyCellToRight(labelCell, rules.cells, textLines);
  if (cellSlot !== null) {
    return cellSlot;
  }
  if (!candidate.hasColon) {
    return findAnswerAreaInOwnCell(candidate, labelCell, rules, textLines, checkboxes);
  }
  const rightLimit = rightEdge(labelCell) - CELL_BORDER_INSET_PX;
  return findTrailingSpaceSlot(candidate, textLines, rightLimit);
};

/** Boxed forms without colons put the answer on a line, below the label, or after a unit. */
const findAnswerAreaInOwnCell = (
  candidate: LabelCandidate,
  labelCell: BoundingBox,
  rules: PageRules,
  textLines: TextLine[],
  checkboxes: BoundingBox[],
): BoundingBox | null => {
  const innerUnderlines = rules.underlines.filter((underline) =>
    isInsideCellBorders(underline, labelCell),
  );
  const underlineSlot = findUnderlineSlot(candidate, innerUnderlines, textLines, rules);
  if (underlineSlot !== null) {
    return underlineSlot;
  }
  const spaceAboveLowerLine = findSpaceAboveLowerLine(candidate, innerUnderlines, textLines);
  if (spaceAboveLowerLine !== null) {
    return spaceAboveLowerLine;
  }
  const spaceBelow = findSpaceBelowTextInCell(candidate, labelCell, textLines);
  if (spaceBelow !== null && isBlank(spaceBelow, rules.nonRuleInk)) {
    return spaceBelow;
  }
  if (sharesRowWithOtherBoxes(labelCell, [...rules.cells, ...checkboxes])) {
    return null;
  }
  const spaceAfter = findSpaceAfterPrintedUnit(candidate, labelCell, textLines);
  if (spaceAfter === null || !isBlank(spaceAfter, rules.nonRuleInk)) {
    return null;
  }
  return spaceAfter;
};

/**
 * Forms with a label column leave a wide gap before the lines, with nothing printed in it;
 * a far-off box border is the edge of another part of the page, not this label's line.
 */
const findUnderlineSlot = (
  candidate: LabelCandidate,
  underlines: BoundingBox[],
  textLines: TextLine[],
  rules: PageRules,
): BoundingBox | null => {
  const labelBox = candidate.line.box;
  const slotLeftMin = candidate.textEndX + SLOT_GAP_PX;
  const matching = underlines.filter(
    (underline) =>
      labelBox.y + Math.floor(labelBox.height / 2) <= underline.y &&
      underline.y <= bottomEdge(labelBox) + labelBox.height &&
      rightEdge(underline) - slotLeftMin >= MIN_SLOT_WIDTH_PX &&
      !isEdgeOfABoxNotWrittenOn(underline, rules) &&
      (underline.x <= candidate.textEndX + MAX_LABEL_TO_UNDERLINE_GAP_PX ||
        isOpenLineAcrossLabelColumn(candidate, underline, textLines, rules.cells)),
  );
  const nearest = minBy(matching, (underline) => Math.abs(underline.x - candidate.textEndX));
  if (nearest === undefined) {
    return null;
  }
  const left = Math.max(nearest.x, slotLeftMin);
  const slotHeight = roundHalfToEven(labelBox.height * UNDERLINE_SLOT_HEIGHT_RATIO);
  const top = topBelowLineAbove(nearest, nearest.y - slotHeight, underlines);
  const slot = box(left, top, rightEdge(nearest) - left, bottomEdge(nearest) - top);
  return belowPrintedText(slot, textLines, underlines, candidate.line);
};

/** Long printed lines run past the slot's sides, so overlap counts rather than the centre. */
const isPrintedWithin = (textBox: BoundingBox, slot: BoundingBox): boolean => {
  const overlapsColumns = textBox.x < rightEdge(slot) && slot.x < rightEdge(textBox);
  const sharedHeight =
    Math.min(bottomEdge(textBox), bottomEdge(slot)) - Math.max(textBox.y, slot.y);
  return overlapsColumns && sharedHeight * 2 >= textBox.height;
};

/** A slot never reaches past the write-on line above it, which belongs to another answer. */
const topBelowLineAbove = (line: BoundingBox, top: number, underlines: BoundingBox[]): number => {
  const lowestRoom = line.y - MIN_TEXT_HEIGHT_PX - SLOT_GAP_PX;
  const linesAbove = underlines
    .filter(
      (other) =>
        Math.max(top, 0) < bottomEdge(other) &&
        bottomEdge(other) <= lowestRoom &&
        other.x < rightEdge(line) &&
        line.x < rightEdge(other),
    )
    .map((other) => bottomEdge(other) + SLOT_GAP_PX);
  return Math.max(top, 0, ...linesAbove);
};

/**
 * Writing goes below any print in the slot; print sitting right on the line means the line
 * is pre-filled or underlines a heading, so it leaves no room to write.
 */
const belowPrintedText = (
  slot: BoundingBox,
  textLines: TextLine[],
  underlines: BoundingBox[],
  labelLine: TextLine | null,
): BoundingBox | null => {
  const printedBottoms = textLines
    .filter(
      (line) =>
        line !== labelLine &&
        isPrintedWithin(line.box, slot) &&
        !isHintOnWriteOnLine(line.box, underlines),
    )
    .map((line) => bottomEdge(line.box));
  const top = Math.max(slot.y, ...printedBottoms.map((bottom) => bottom + SLOT_GAP_PX));
  if (bottomEdge(slot) - top < MIN_WRITING_HEIGHT_PX) {
    return null;
  }
  return box(slot.x, top, slot.width, bottomEdge(slot) - top);
};

const isOpenLineAcrossLabelColumn = (
  candidate: LabelCandidate,
  underline: BoundingBox,
  textLines: TextLine[],
  cells: BoundingBox[],
): boolean => {
  const hasTextBetween = textLines.some(
    (line) =>
      line !== candidate.line &&
      candidate.textEndX <= line.box.x &&
      line.box.x < underline.x &&
      shareRow(line.box, candidate.line.box),
  );
  return !hasTextBetween && !isCellBorder(underline, cells);
};

/** Some forms print the label under its write-on line, starting where the line starts. */
const findSlotOnLineAboveLabel = (
  candidate: LabelCandidate,
  underlines: BoundingBox[],
  textLines: TextLine[],
): BoundingBox | null => {
  const labelBox = candidate.line.box;
  const linesAbove = underlines.filter(
    (underline) =>
      Math.abs(underline.x - labelBox.x) <= LINE_END_ALIGNMENT_PX &&
      labelBox.y - bottomEdge(underline) >= 0 &&
      labelBox.y - bottomEdge(underline) <= labelBox.height &&
      rightEdge(underline) - rightEdge(labelBox) >= MIN_SLOT_WIDTH_PX,
  );
  const nearest = maxBy(linesAbove, bottomEdge);
  if (nearest === undefined) {
    return null;
  }
  const slotHeight = roundHalfToEven(labelBox.height * UNDERLINE_SLOT_HEIGHT_RATIO);
  const top = topBelowLineAbove(nearest, nearest.y - slotHeight, underlines);
  const slot = box(nearest.x, top, nearest.width, bottomEdge(nearest) - top);
  return belowPrintedText(slot, textLines, underlines, candidate.line);
};

/** Date cells print the label at the top and the write-on line lower down, hint below it. */
const findSpaceAboveLowerLine = (
  candidate: LabelCandidate,
  innerUnderlines: BoundingBox[],
  textLines: TextLine[],
): BoundingBox | null => {
  const labelBox = candidate.line.box;
  const lowerLines = innerUnderlines.filter(
    (underline) =>
      underline.y > bottomEdge(labelBox) + labelBox.height && hasHintUnder(underline, textLines),
  );
  const nearest = minBy(lowerLines, (underline) => underline.y);
  if (nearest === undefined) {
    return null;
  }
  const top = bottomEdge(labelBox) + SLOT_GAP_PX;
  return box(nearest.x, top, nearest.width, bottomEdge(nearest) - top);
};

const hasHintUnder = (underline: BoundingBox, textLines: TextLine[]): boolean =>
  textLines.some(
    (line) => line.box.y > underline.y && isHintOnWriteOnLine(line.box, [underline]),
  );

const findTrailingSpaceSlot = (
  candidate: LabelCandidate,
  textLines: TextLine[],
  rightLimit: number,
): BoundingBox | null => {
  const labelBox = candidate.line.box;
  const left = candidate.textEndX + SLOT_GAP_PX;
  const followingLines = textLines
    .filter(
      (line) => line !== candidate.line && line.box.x > left && shareRow(line.box, labelBox),
    )
    .map((line) => line.box.x);
  const right = Math.min(rightLimit, ...followingLines) - SLOT_GAP_PX;
  if (right - left < MIN_SLOT_WIDTH_PX) {
    return null;
  }
  const padding = roundHalfToEven(labelBox.height * SPACE_SLOT_PADDING_RATIO);
  const top = Math.max(labelBox.y - padding, 0);
  return box(left, top, right - left, bottomEdge(labelBox) + padding - top);
};

/**
 * Boxed forms print the label at the top of a box and leave the answer space below it.
 * Printed tables centre their text instead, or list several spaced-out lines in one cell.
 */
const findSpaceBelowTextInCell = (
  candidate: LabelCandidate,
  labelCell: BoundingBox,
  textLines: TextLine[],
): BoundingBox | null => {
  const cellTextBoxes = sortedBy(
    textLines
      .map((line) => line.box)
      .filter((lineBox) => findContainingCell(lineBox, [labelCell]) !== null),
    (lineBox) => lineBox.y,
  );
  const firstTextBox = cellTextBoxes[0];
  if (firstTextBox === undefined || !isOneStackedBlock(cellTextBoxes)) {
    return null;
  }
  const top = Math.max(...cellTextBoxes.map(bottomEdge)) + SLOT_GAP_PX;
  const bottom = bottomEdge(labelCell) - CELL_BORDER_INSET_PX;
  const spaceAboveText = firstTextBox.y - labelCell.y;
  const spaceBelowText = bottom - top;
  if (spaceBelowText < candidate.line.box.height) {
    return null;
  }
  if (spaceBelowText < spaceAboveText * MIN_SPACE_BELOW_TO_ABOVE_LABEL_RATIO) {
    return null;
  }
  const left = labelCell.x + CELL_BORDER_INSET_PX;
  return box(left, top, rightEdge(labelCell) - CELL_BORDER_INSET_PX - left, bottom - top);
};

/** Lines of one label sit close together; list items are spaced apart. */
const isOneStackedBlock = (boxesTopDown: BoundingBox[]): boolean =>
  pairwise(boxesTopDown).every(
    ([upper, lower]) => lower.y - bottomEdge(upper) <= MAX_STACKED_LABEL_LINE_GAP_PX,
  );

/**
 * A unit printed after the label, such as "HKD", means the answer is written after it.
 * A row with more print than "label, unit" is a line of a printed table, not a question.
 */
const findSpaceAfterPrintedUnit = (
  candidate: LabelCandidate,
  labelCell: BoundingBox,
  textLines: TextLine[],
): BoundingBox | null => {
  const printedOnRow = textLines.filter(
    (line) =>
      line !== candidate.line &&
      shareRow(line.box, candidate.line.box) &&
      findContainingCell(line.box, [labelCell]) !== null,
  );
  const printedAfterLabel = printedOnRow.filter((line) => line.box.x > candidate.textEndX);
  const [unitLine] = printedAfterLabel;
  if (printedOnRow.length !== 1 || printedAfterLabel.length !== 1 || unitLine === undefined) {
    return null;
  }
  const unit = parseLabelCandidate(unitLine);
  if (unit === null) {
    return null;
  }
  return findTrailingSpaceSlot(unit, textLines, rightEdge(labelCell) - CELL_BORDER_INSET_PX);
};

/** Bilingual options print one language above the other, so take the top line. */
const findCheckboxLabelLine = (square: BoundingBox, textLines: TextLine[]): TextLine | null => {
  const squareCenterX = square.x + Math.floor(square.width / 2);
  const maxLabelHeight = square.height * MAX_CHECKBOX_LABEL_HEIGHT_RATIO;
  const followingLines = textLines.filter(
    (line) =>
      squareCenterX < line.box.x &&
      line.box.x <= rightEdge(square) + MAX_CHECKBOX_LABEL_GAP_PX &&
      line.box.height <= maxLabelHeight &&
      shareRow(line.box, square),
  );
  return minBy(followingLines, (line) => line.box.y) ?? null;
};

const sharesRowWithOtherBoxes = (labelCell: BoundingBox, boxes: BoundingBox[]): boolean =>
  boxes.some((other) => !isSameBox(other, labelCell) && shareRow(other, labelCell));

const isInsideCellBorders = (inner: BoundingBox, cell: BoundingBox): boolean => {
  const isWithinColumns = cell.x <= inner.x && rightEdge(inner) <= rightEdge(cell);
  const isBetweenBorders =
    cell.y + CELL_BORDER_INSET_PX < inner.y &&
    bottomEdge(inner) < bottomEdge(cell) - CELL_BORDER_INSET_PX;
  return isWithinColumns && isBetweenBorders;
};

const isBlank = (area: BoundingBox, nonRuleInk: Raster): boolean => {
  const ink = sliceBox(nonRuleInk, area);
  return countNonZero(ink) <= ink.width * ink.height * MAX_BLANK_AREA_INK_FRACTION;
};

const findContainingCell = (inner: BoundingBox, cells: BoundingBox[]): BoundingBox | null => {
  const centerX = inner.x + Math.floor(inner.width / 2);
  const centerY = inner.y + Math.floor(inner.height / 2);
  return (
    cells.find(
      (cell) =>
        cell.x <= centerX &&
        centerX <= rightEdge(cell) &&
        cell.y <= centerY &&
        centerY <= bottomEdge(cell),
    ) ?? null
  );
};

const findEmptyCellToRight = (
  labelCell: BoundingBox,
  cells: BoundingBox[],
  textLines: TextLine[],
): BoundingBox | null => {
  const candidates = cells.filter(
    (cell) =>
      cell.x >= rightEdge(labelCell) - CELL_BORDER_INSET_PX * 2 &&
      shareRow(cell, labelCell) &&
      !containsText(cell, textLines),
  );
  const nearest = minBy(candidates, (cell) => cell.x);
  return nearest === undefined ? null : insetCell(nearest);
};

const insetCell = (cell: BoundingBox): BoundingBox =>
  box(
    cell.x + CELL_BORDER_INSET_PX,
    cell.y + CELL_BORDER_INSET_PX,
    Math.max(cell.width - CELL_BORDER_INSET_PX * 2, 1),
    Math.max(cell.height - CELL_BORDER_INSET_PX * 2, 1),
  );

const containsText = (cell: BoundingBox, textLines: TextLine[]): boolean =>
  textLines.some((line) => findContainingCell(line.box, [cell]) !== null);

const shareRow = (first: BoundingBox, second: BoundingBox): boolean => {
  const overlap = Math.min(bottomEdge(first), bottomEdge(second)) - Math.max(first.y, second.y);
  return overlap >= SAME_ROW_OVERLAP_RATIO * Math.min(first.height, second.height);
};

const overlapsExisting = (candidate: BoundingBox, takenBoxes: BoundingBox[]): boolean =>
  takenBoxes.some((taken) => overlapRatio(candidate, taken) > DUPLICATE_SLOT_OVERLAP_RATIO);

const overlapRatio = (first: BoundingBox, second: BoundingBox): number => {
  const overlapWidth =
    Math.min(rightEdge(first), rightEdge(second)) - Math.max(first.x, second.x);
  const overlapHeight =
    Math.min(bottomEdge(first), bottomEdge(second)) - Math.max(first.y, second.y);
  if (overlapWidth <= 0 || overlapHeight <= 0) {
    return 0;
  }
  const smallerArea = Math.min(first.width * first.height, second.width * second.height);
  return (overlapWidth * overlapHeight) / smallerArea;
};

const clipToPage = (slotBox: BoundingBox, width: number, height: number): BoundingBox => {
  const right = Math.min(rightEdge(slotBox), width);
  const bottom = Math.min(bottomEdge(slotBox), height);
  return box(slotBox.x, slotBox.y, right - slotBox.x, bottom - slotBox.y);
};
