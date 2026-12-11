import { bottomEdge, isSameBox, rightEdge } from '../shared/boundingBox.js';
import { PaddleModelUnavailableError } from '../shared/errors.js';
import { cropBox, enclosingBox } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';
import type { CropReader } from '../reading/types.js';
import type { BoundingBox } from '../shared/schemas.js';
import { sortedBy } from '../shared/ordering.js';
import {
  MAX_LABEL_ABOVE_BOX_GAP_PX,
  findPrintedTextLines,
  findRuledCells,
  type DetectedSlot,
} from './fieldDetection.js';

// Only the whole heading counts: forms also print short internal codes such as
// "Internal use 内部專用：243 / 280" beside answers the member fills in.
const STAFF_ONLY_HEADING_PATTERN = /\bfor\s+(bank|internal)\s+use\s+only\b/i;
const HEADING_CROP_MARGIN_PX = 4;
// "For Bank Use Only" in the smallest print a form uses; narrower lines, such as tick-column
// headers, can't hold it and would only cost a model call each.
const MIN_HEADING_WIDTH_PX = 80;
const MAX_ADJOINING_CELL_GAP_PX = 8;
const MIN_FIELDS_IN_HEADED_BOX = 2;

export type SectionHeading = {
  headingBox: BoundingBox;
  sectionBox: BoundingBox;
};

/**
 * A heading names a whole section: printed on open paper just above a table or box, or along
 * the top of a box that holds several fields. Only sections holding detected fields are
 * returned, since reading a heading costs a model call.
 */
export const findSectionHeadings = (
  image: Raster,
  slots: readonly DetectedSlot[],
): SectionHeading[] => {
  const cells = findRuledCells(image);
  const lineBoxes = sortedBy(
    findPrintedTextLines(image).map((line) => line.box),
    (lineBox) => [lineBox.y, lineBox.x],
  );
  const headingPieces = [
    ...findHeadingPiecesAboveTables(lineBoxes, cells),
    ...findHeadingPiecesAtTopOfBoxes(lineBoxes, cellsHoldingSeveralFields(cells, slots)),
  ];
  return joinPiecesOnTheSameRow(headingPieces).filter(
    (heading) =>
      heading.headingBox.width >= MIN_HEADING_WIDTH_PX &&
      slots.some((slot) => isCentreInside(slot.box, heading.sectionBox)),
  );
};

const findHeadingPiecesAboveTables = (
  lineBoxes: readonly BoundingBox[],
  cells: readonly BoundingBox[],
): SectionHeading[] =>
  lineBoxes
    .filter((lineBox) => !cells.some((cell) => isCentreInside(lineBox, cell)))
    .flatMap((lineBox) => {
      const sectionCells = findTableBelow(lineBox, cells);
      if (sectionCells.length === 0) {
        return [];
      }
      return [{ headingBox: lineBox, sectionBox: enclosingBox(sectionCells) }];
    });

const findHeadingPiecesAtTopOfBoxes = (
  lineBoxes: readonly BoundingBox[],
  boxes: readonly BoundingBox[],
): SectionHeading[] =>
  lineBoxes.flatMap((lineBox) => {
    const sectionBox = boxes.find((box) => isCentreInside(lineBox, box));
    if (sectionBox === undefined || lineBox.y - sectionBox.y > MAX_LABEL_ABOVE_BOX_GAP_PX) {
      return [];
    }
    return [{ headingBox: lineBox, sectionBox }];
  });

/** A box with one field is that field's own labelled cell, not a section with a heading. */
const cellsHoldingSeveralFields = (
  cells: readonly BoundingBox[],
  slots: readonly DetectedSlot[],
): BoundingBox[] =>
  cells.filter(
    (cell) =>
      slots.filter((slot) => isCentreInside(slot.box, cell)).length >= MIN_FIELDS_IN_HEADED_BOX,
  );

/** Widely spaced words of one heading are found as separate lines; they are read together. */
const joinPiecesOnTheSameRow = (pieces: readonly SectionHeading[]): SectionHeading[] => {
  const headings: SectionHeading[] = [];
  for (const piece of pieces) {
    const index = headings.findIndex((heading) => isSameHeadingRow(heading, piece));
    const heading = headings[index];
    if (heading === undefined) {
      headings.push(piece);
      continue;
    }
    const headingBox = enclosingBox([heading.headingBox, piece.headingBox]);
    headings[index] = { headingBox, sectionBox: heading.sectionBox };
  }
  return headings;
};

const isSameHeadingRow = (heading: SectionHeading, piece: SectionHeading): boolean => {
  const sharesRow =
    piece.headingBox.y <= bottomEdge(heading.headingBox) &&
    heading.headingBox.y <= bottomEdge(piece.headingBox);
  return sharesRow && isSameBox(heading.sectionBox, piece.sectionBox);
};

/** Drop fields in sections headed "For Bank Use Only" or "For Internal Use Only". */
export const dropStaffOnlySections = async (
  image: Raster,
  slots: DetectedSlot[],
  headingReader: CropReader,
): Promise<DetectedSlot[]> => {
  const staffOnlySections: BoundingBox[] = [];
  for (const heading of findSectionHeadings(image, slots)) {
    const headingText = await readHeading(image, heading.headingBox, headingReader);
    if (headingText === null) {
      return slots;
    }
    if (STAFF_ONLY_HEADING_PATTERN.test(headingText)) {
      staffOnlySections.push(heading.sectionBox);
    }
  }
  return slots.filter(
    (slot) => !staffOnlySections.some((section) => isCentreInside(slot.box, section)),
  );
};

/** Without the model the headings can't be read, so every field stays for the person to judge. */
const readHeading = async (
  image: Raster,
  headingBox: BoundingBox,
  headingReader: CropReader,
): Promise<string | null> => {
  try {
    const reading = await headingReader.read(cropBox(image, headingBox, HEADING_CROP_MARGIN_PX));
    return reading.text;
  } catch (error) {
    if (error instanceof PaddleModelUnavailableError) {
      return null;
    }
    throw error;
  }
};

/** The cells that start just below the heading, plus every cell joined to them. */
const findTableBelow = (headingBox: BoundingBox, cells: readonly BoundingBox[]): BoundingBox[] => {
  const tableCells = cells.filter((cell) => startsJustBelow(cell, headingBox));
  const remainingCells = cells.filter((cell) => !tableCells.includes(cell));
  let joinedCell = remainingCells.find((cell) => adjoinsAny(cell, tableCells));
  while (joinedCell !== undefined) {
    tableCells.push(joinedCell);
    remainingCells.splice(remainingCells.indexOf(joinedCell), 1);
    joinedCell = remainingCells.find((cell) => adjoinsAny(cell, tableCells));
  }
  return tableCells;
};

const startsJustBelow = (cell: BoundingBox, headingBox: BoundingBox): boolean => {
  const gapBelowHeading = cell.y - bottomEdge(headingBox);
  const overlapsHorizontally = cell.x <= rightEdge(headingBox) && headingBox.x <= rightEdge(cell);
  const isJustBelow = 0 <= gapBelowHeading && gapBelowHeading <= MAX_LABEL_ABOVE_BOX_GAP_PX;
  return overlapsHorizontally && isJustBelow;
};

const adjoinsAny = (cell: BoundingBox, tableCells: readonly BoundingBox[]): boolean =>
  tableCells.some((tableCell) => adjoins(cell, tableCell));

const adjoins = (first: BoundingBox, second: BoundingBox): boolean => {
  const horizontalGap = Math.max(first.x - rightEdge(second), second.x - rightEdge(first));
  const verticalGap = Math.max(first.y - bottomEdge(second), second.y - bottomEdge(first));
  return horizontalGap <= MAX_ADJOINING_CELL_GAP_PX && verticalGap <= MAX_ADJOINING_CELL_GAP_PX;
};

const isCentreInside = (inner: BoundingBox, outer: BoundingBox): boolean => {
  const centreX = inner.x + inner.width / 2;
  const centreY = inner.y + inner.height / 2;
  return (
    outer.x <= centreX &&
    centreX <= rightEdge(outer) &&
    outer.y <= centreY &&
    centreY <= bottomEdge(outer)
  );
};
