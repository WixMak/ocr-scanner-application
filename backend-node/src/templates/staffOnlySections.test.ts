import type { Mat } from '@techstark/opencv-js';
import { bottomEdge, rightEdge } from '../shared/boundingBox.js';
import { PaddleModelUnavailableError } from '../shared/errors.js';
import type { Raster } from '../shared/raster.js';
import type { CropReader, Reading } from '../reading/types.js';
import type { BoundingBox } from '../shared/schemas.js';
import { drawLine, drawOn, drawRectangle, drawText, whitePage, type Point } from '../test/forms.js';
import { createDetectedSlot, type DetectedSlot } from './fieldDetection.js';
import { dropStaffOnlySections, findSectionHeadings } from './staffOnlySections.js';

const TABLE_LEFT = 100;
const TABLE_MIDDLE = 800;
const TABLE_RIGHT = 1500;
const ROW_HEIGHT = 50;
const HEADING_TO_TABLE_GAP_PX = 15;
const MEMBER_TABLE_TOP = 200;
const BANK_TABLE_TOP = 600;
const NARROW_HEADING_TABLE_TOP = 900;
const RULE_THICKNESS = 2;
const HEADING_STYLE = { scale: 1, thickness: 2 };
const CELL_TEXT_STYLE = { scale: 0.7, thickness: 2 };

/** A two-row table: questions on the left, answers written on the right. */
const drawTable = (canvas: Mat, top: number, rowLabels: readonly string[]): void => {
  const bottom = top + ROW_HEIGHT * rowLabels.length;
  const rule = { thickness: RULE_THICKNESS };
  drawRectangle(canvas, [TABLE_LEFT, top], [TABLE_RIGHT, bottom], rule);
  drawLine(canvas, [TABLE_MIDDLE, top], [TABLE_MIDDLE, bottom], rule);
  rowLabels.forEach((rowLabel, row) => {
    const rowTop = top + ROW_HEIGHT * row;
    if (row > 0) {
      drawLine(canvas, [TABLE_LEFT, rowTop], [TABLE_RIGHT, rowTop], rule);
    }
    drawText(canvas, rowLabel, [TABLE_LEFT + 10, rowTop + 32], CELL_TEXT_STYLE);
  });
};

const drawHeading = (canvas: Mat, heading: string, tableTop: number): void => {
  const baseline: Point = [TABLE_LEFT, tableTop - HEADING_TO_TABLE_GAP_PX];
  drawText(canvas, heading, baseline, HEADING_STYLE);
};

const makeFormWithBankSection = (): Raster =>
  drawOn(whitePage(), (canvas) => {
    drawHeading(canvas, 'MEMBER DETAILS', MEMBER_TABLE_TOP);
    drawTable(canvas, MEMBER_TABLE_TOP, ['Name', 'Fund Internal use 243']);
    drawHeading(canvas, 'FOR BANK USE ONLY', BANK_TABLE_TOP);
    drawTable(canvas, BANK_TABLE_TOP, ['Reference', 'Account']);
    drawHeading(canvas, '%', NARROW_HEADING_TABLE_TOP);
    drawTable(canvas, NARROW_HEADING_TABLE_TOP, ['Share', 'Total']);
  });

const HEADED_BOX_TOP = 300;
const HEADED_BOX_BOTTOM = 500;
const LABELLED_CELL_TOP = 700;
const LABELLED_CELL_BOTTOM = 800;

/** A box with its heading printed along the top, above two fields; then a one-field cell. */
const makeFormWithHeadedBox = (heading: string): Raster =>
  drawOn(whitePage(), (canvas) => {
    const rule = { thickness: RULE_THICKNESS };
    drawRectangle(canvas, [TABLE_LEFT, HEADED_BOX_TOP], [TABLE_RIGHT, HEADED_BOX_BOTTOM], rule);
    drawText(canvas, heading, [TABLE_LEFT + 10, HEADED_BOX_TOP + 30], HEADING_STYLE);
    const labelledCellBottomRight: Point = [TABLE_RIGHT, LABELLED_CELL_BOTTOM];
    drawRectangle(canvas, [TABLE_LEFT, LABELLED_CELL_TOP], labelledCellBottomRight, rule);
    const labelBaseline: Point = [TABLE_LEFT + 10, LABELLED_CELL_TOP + 30];
    drawText(canvas, 'FOR BANK USE ONLY', labelBaseline, HEADING_STYLE);
  });

const headedBoxSlots = [360, 430].map((top) =>
  createDetectedSlot('', { x: TABLE_LEFT + 20, y: top, width: 1000, height: 50 }),
);
const labelledCellSlot = createDetectedSlot('', {
  x: TABLE_LEFT + 20,
  y: LABELLED_CELL_TOP + 45,
  width: 1000,
  height: 45,
});

const answerSlot = (tableTop: number, row: number): DetectedSlot =>
  createDetectedSlot('', {
    x: TABLE_MIDDLE + 6,
    y: tableTop + ROW_HEIGHT * row + 6,
    width: TABLE_RIGHT - TABLE_MIDDLE - 12,
    height: ROW_HEIGHT - 12,
  });

const memberSlots = [answerSlot(MEMBER_TABLE_TOP, 0), answerSlot(MEMBER_TABLE_TOP, 1)];
const bankSlots = [answerSlot(BANK_TABLE_TOP, 0), answerSlot(BANK_TABLE_TOP, 1)];
const narrowHeadingSlots = [answerSlot(NARROW_HEADING_TABLE_TOP, 0)];
const allSlots = [...memberSlots, ...bankSlots, ...narrowHeadingSlots];

type FakeHeadingReader = CropReader & { crops: Raster[] };

/** Reads the headings top to bottom, answering each with the next of the given texts. */
const createHeadingReader = (headingTexts: readonly string[]): FakeHeadingReader => {
  const reader: FakeHeadingReader = {
    name: 'fake-heading',
    crops: [],
    read: async (crop): Promise<Reading> => {
      const text = headingTexts[reader.crops.length] ?? '';
      reader.crops.push(crop);
      return { engine: reader.name, model: 'fake-model', text, confidence: 1, durationMs: 0 };
    },
  };
  return reader;
};

const failingHeadingReader = (error: Error): FakeHeadingReader => {
  const reader: FakeHeadingReader = {
    name: 'fake-heading',
    crops: [],
    read: async (crop) => {
      reader.crops.push(crop);
      throw error;
    },
  };
  return reader;
};

const slotsInside = (section: BoundingBox | undefined): DetectedSlot[] =>
  allSlots.filter(
    ({ box }) =>
      section !== undefined &&
      section.x <= box.x &&
      section.y <= box.y &&
      rightEdge(box) <= rightEdge(section) &&
      bottomEdge(box) <= bottomEdge(section),
  );

describe('findSectionHeadings', () => {
  it('pairs each wide heading with the whole table printed just below it', () => {
    const headings = findSectionHeadings(makeFormWithBankSection(), allSlots);

    expect(headings).toHaveLength(2);
    expect(slotsInside(headings[0]?.sectionBox)).toEqual(memberSlots);
    expect(slotsInside(headings[1]?.sectionBox)).toEqual(bankSlots);
    expect(headings[0]?.headingBox.y).toBeLessThan(MEMBER_TABLE_TOP);
    expect(headings[1]?.headingBox.y).toBeLessThan(BANK_TABLE_TOP);
  });

  it('leaves out a table that holds no detected fields', () => {
    const headings = findSectionHeadings(makeFormWithBankSection(), bankSlots);

    expect(headings).toHaveLength(1);
    expect(slotsInside(headings[0]?.sectionBox)).toEqual(bankSlots);
  });

  it('finds no heading on a page without tables', () => {
    const page = drawOn(whitePage(), (canvas) => drawHeading(canvas, 'FOR BANK USE ONLY', 400));

    expect(findSectionHeadings(page, allSlots)).toEqual([]);
  });
});

describe('findSectionHeadings in a box', () => {
  it('reads a heading along the top of a box holding several fields, not a one-field cell', () => {
    const page = makeFormWithHeadedBox('FOR INTERNAL USE ONLY');

    const headings = findSectionHeadings(page, [...headedBoxSlots, labelledCellSlot]);

    expect(headings).toHaveLength(1);
    expect(headings[0]?.headingBox.y).toBeLessThan(headedBoxSlots[0]?.box.y ?? 0);
  });
});

describe('dropStaffOnlySections', () => {
  it('drops the fields in a box headed For Internal Use Only', async () => {
    const reader = createHeadingReader(['For Internal Use Only']);
    const page = makeFormWithHeadedBox('FOR INTERNAL USE ONLY');

    const kept = await dropStaffOnlySections(page, [...headedBoxSlots, labelledCellSlot], reader);

    expect(kept).toEqual([labelledCellSlot]);
  });

  it('drops the fields in a section headed For Bank Use Only', async () => {
    const reader = createHeadingReader(['Member Details', 'For Bank Use Only 銀行專用']);

    const kept = await dropStaffOnlySections(makeFormWithBankSection(), allSlots, reader);

    expect(kept).toEqual([...memberSlots, ...narrowHeadingSlots]);
    expect(reader.crops).toHaveLength(2);
  });

  it.each(['FOR INTERNAL USE ONLY', 'for internal  use only 內部專用'])(
    'drops the fields in a section headed %s',
    async (heading) => {
      const reader = createHeadingReader(['Member Details', heading]);

      const kept = await dropStaffOnlySections(makeFormWithBankSection(), allSlots, reader);

      expect(kept).toEqual([...memberSlots, ...narrowHeadingSlots]);
    },
  );

  it.each(['Internal use 内部專用：243 / 280', 'Bank Account Details', 'For Office Use Only'])(
    'keeps the fields under the heading %s',
    async (heading) => {
      const reader = createHeadingReader(['Member Details', heading]);

      const kept = await dropStaffOnlySections(makeFormWithBankSection(), allSlots, reader);

      expect(kept).toEqual(allSlots);
    },
  );

  it('keeps every field without reading when no section holds fields', async () => {
    const reader = createHeadingReader([]);

    const kept = await dropStaffOnlySections(makeFormWithBankSection(), [], reader);

    expect(kept).toEqual([]);
    expect(reader.crops).toEqual([]);
  });

  it('keeps every field when the model is unavailable', async () => {
    const reader = failingHeadingReader(new PaddleModelUnavailableError('/models/rec.onnx'));

    const kept = await dropStaffOnlySections(makeFormWithBankSection(), allSlots, reader);

    expect(kept).toEqual(allSlots);
    expect(reader.crops).toHaveLength(1);
  });

  it('passes on any other failure', async () => {
    const reader = failingHeadingReader(new TypeError('broken crop'));

    await expect(
      dropStaffOnlySections(makeFormWithBankSection(), allSlots, reader),
    ).rejects.toThrow(TypeError);
  });
});
