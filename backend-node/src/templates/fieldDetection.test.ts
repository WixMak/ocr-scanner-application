import type { Mat } from '@techstark/opencv-js';
import { bottomEdge, rightEdge } from '../shared/boundingBox.js';
import { cv } from '../shared/openCv.js';
import { NORMALISED_PAGE_WIDTH } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';
import type { TextLine } from '../reading/types.js';
import type { BoundingBox } from '../shared/schemas.js';
import {
  NAME_LABEL_BOX,
  NAME_UNDERLINE_LEFT,
  NAME_UNDERLINE_RIGHT,
  NAME_UNDERLINE_Y,
  drawLine,
  drawOn,
  drawRectangle,
  drawText,
  makeBlankForm,
  whitePage,
} from '../test/forms.js';
import {
  MAX_LABEL_ABOVE_BOX_GAP_PX,
  MIN_ANSWER_SPACE_HEIGHT_PX,
  MIN_TICK_BOX_CLEARANCE_PX,
  PAGE_MARGIN_PX,
  createDetectedSlot,
  detectFieldSlots,
  findPrintedTextLines,
  openCvFieldDetector,
  parseLabelCandidate,
  refineDetectedSlots,
  type DetectedOption,
  type DetectedSlot,
} from './fieldDetection.js';

const TABLE_TOP = 500;
const TABLE_ROW_HEIGHT = 100;
const TABLE_LEFT = 100;
const TABLE_SPLIT = 600;
const TABLE_RIGHT = 1400;
const BOX_TOP = 300;
const BOX_BOTTOM = 450;
const SINGLE_ROW_BOX_BOTTOM = 370;
const DASHED_LINE_Y = 420;
const DASH_LENGTH_PX = 6;
const DASH_PERIOD_PX = 11;
const CHECKBOX_SIDE_PX = 34;
const PATTERN_BLOCK_PX = 8;
const PATTERN_COLUMNS = 12;
const PATTERN_ROWS = 10;
const BORDER = 3;
// A cell starts just inside its border: half the drawn line plus the gap closing the ruling.
const CELL_EDGE_TOLERANCE_PX = 5;
const THIN = 2;

type Draw = (canvas: Mat) => void;

const drawPage = (...draws: Draw[]): Raster =>
  drawOn(whitePage(), (canvas) => draws.forEach((draw) => draw(canvas)));

const isNear = (actual: number, expected: number, tolerance: number): boolean =>
  Math.abs(actual - expected) <= tolerance;

const expectNear = (actual: number, expected: number, tolerance: number): void => {
  expect({ actual, isNear: isNear(actual, expected, tolerance) }).toEqual({ actual, isNear: true });
};

const textLine = (
  text: string,
  { x, y, width, height = 40 }: { x: number; y: number; width: number; height?: number },
): TextLine => ({ text, confidence: 0.99, box: { x, y, width, height } });

const nameLabelLine = (): TextLine => ({ text: 'Name:', confidence: 0.99, box: NAME_LABEL_BOX });

const twoRowTable: Draw = (canvas) => {
  for (let row = 0; row < 2; row += 1) {
    const top = TABLE_TOP + row * TABLE_ROW_HEIGHT;
    drawRectangle(canvas, [TABLE_LEFT, top], [TABLE_SPLIT, top + TABLE_ROW_HEIGHT], {
      thickness: BORDER,
    });
    drawRectangle(canvas, [TABLE_SPLIT, top], [TABLE_RIGHT, top + TABLE_ROW_HEIGHT], {
      thickness: BORDER,
    });
  }
};

const box =
  (left: number, top: number, right: number, bottom: number, thickness = BORDER): Draw =>
  (canvas) =>
    drawRectangle(canvas, [left, top], [right, bottom], { thickness });

const line =
  (start: [number, number], end: [number, number], thickness = THIN): Draw =>
  (canvas) =>
    drawLine(canvas, start, end, { thickness });

const text =
  (value: string, baseline: [number, number], { scale = 1, thickness = THIN } = {}): Draw =>
  (canvas) =>
    drawText(canvas, value, baseline, { scale, thickness });

const dashedLine =
  (y: number, left: number, right: number): Draw =>
  (canvas) => {
    for (let dashLeft = left; dashLeft < right - DASH_LENGTH_PX; dashLeft += DASH_PERIOD_PX) {
      drawLine(canvas, [dashLeft, y], [dashLeft + DASH_LENGTH_PX - 1, y], { thickness: THIN });
    }
  };

const checkbox =
  (x: number, y: number): Draw =>
  (canvas) =>
    drawRectangle(canvas, [x, y], [x + CHECKBOX_SIDE_PX, y + CHECKBOX_SIDE_PX], {
      thickness: THIN,
    });

const filledBlock =
  (left: number, top: number, right: number, bottom: number): Draw =>
  (canvas) =>
    drawRectangle(canvas, [left, top], [right, bottom], { thickness: cv.FILLED });

const qrLikePattern =
  (x: number, y: number): Draw =>
  (canvas) => {
    for (let row = 0; row < PATTERN_ROWS; row += 1) {
      for (let column = 0; column < PATTERN_COLUMNS; column += 1) {
        if ((row + column) % 2 !== 0) {
          continue;
        }
        const blockX = x + column * PATTERN_BLOCK_PX;
        const blockY = y + row * PATTERN_BLOCK_PX;
        filledBlock(blockX, blockY, blockX + PATTERN_BLOCK_PX - 1, blockY + PATTERN_BLOCK_PX - 1)(
          canvas,
        );
      }
    }
  };

const singleRowBox: Draw = box(TABLE_LEFT, BOX_TOP, TABLE_RIGHT, SINGLE_ROW_BOX_BOTTOM);

const labelsOf = (slots: DetectedSlot[]): string[] => slots.map((slot) => slot.label);
const optionLabelsOf = (slot: DetectedSlot | undefined): string[] =>
  slot?.options.map((option) => option.label) ?? [];

const onlySlot = (slots: DetectedSlot[]): DetectedSlot => {
  expect(slots).toHaveLength(1);
  const [slot] = slots;
  if (slot === undefined) {
    throw new Error('No slot found');
  }
  return slot;
};

describe('detectFieldSlots with underlines', () => {
  it('gives a label followed by an underline the slot above the line', () => {
    const slot = onlySlot(detectFieldSlots(makeBlankForm(), [nameLabelLine()]));

    expect(slot.label).toBe('Name');
    expect(slot.box.x).toBeGreaterThanOrEqual(NAME_UNDERLINE_LEFT - 5);
    expectNear(rightEdge(slot.box), NAME_UNDERLINE_RIGHT, 5);
    expect(slot.box.y).toBeLessThan(NAME_UNDERLINE_Y);
    expect(NAME_UNDERLINE_Y).toBeLessThan(bottomEdge(slot.box) + 5);
  });

  it('produces one slot for two labels sharing one underline', () => {
    const labels = [
      textLine('Name:', { x: 100, y: 200, width: 200 }),
      textLine('Name:', { x: 105, y: 202, width: 200 }),
    ];

    expect(detectFieldSlots(makeBlankForm(), labels)).toHaveLength(1);
  });
});

describe('detectFieldSlots in tables', () => {
  it('gives a label in a table cell the empty cell to its right', () => {
    const labels = [
      textLine('雇主 Employer', { x: 120, y: TABLE_TOP + 30, width: 250 }),
      textLine('月薪 Salary', { x: 120, y: TABLE_TOP + TABLE_ROW_HEIGHT + 30, width: 220 }),
    ];

    const slots = detectFieldSlots(drawPage(twoRowTable), labels);

    expect(labelsOf(slots)).toEqual(['雇主 Employer', '月薪 Salary']);
    const firstCell = slots[0]?.box;
    expectNear(firstCell?.x ?? 0, TABLE_SPLIT, 8);
    expectNear(firstCell === undefined ? 0 : rightEdge(firstCell), TABLE_RIGHT, 8);
    expectNear(firstCell?.y ?? 0, TABLE_TOP, 8);
  });

  it('uses the space inside its own cell when the neighbouring cell has text', () => {
    const labels = [
      textLine('Ref:', { x: 120, y: TABLE_TOP + 30, width: 80 }),
      textLine('Printed value', { x: 640, y: TABLE_TOP + 30, width: 300 }),
    ];

    const slot = onlySlot(detectFieldSlots(drawPage(twoRowTable), labels));

    expect(slot.label).toBe('Ref');
    expect(rightEdge(slot.box)).toBeLessThanOrEqual(TABLE_SPLIT);
  });

  it('ignores a label in a cell without a colon or an empty neighbour', () => {
    const labels = [
      textLine('Item', { x: 120, y: TABLE_TOP + 30, width: 80 }),
      textLine('Amount', { x: 640, y: TABLE_TOP + 30, width: 150 }),
    ];

    expect(detectFieldSlots(drawPage(twoRowTable), labels)).toEqual([]);
  });
});

describe('detectFieldSlots in boxes', () => {
  it('gives a label at the top of a box the empty space below it', () => {
    const page = drawPage(box(TABLE_LEFT, BOX_TOP, TABLE_RIGHT, BOX_BOTTOM));
    const labels = [textLine('Bank Name 銀行名稱', { x: 120, y: BOX_TOP + 10, width: 300 })];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(slot.label).toBe('Bank Name 銀行名稱');
    expect(slot.box.y).toBeGreaterThan(BOX_TOP + 50);
    expectNear(bottomEdge(slot.box), BOX_BOTTOM, 8);
    expectNear(slot.box.x, TABLE_LEFT, 8);
    expectNear(rightEdge(slot.box), TABLE_RIGHT, 8);
  });

  it('gives a two-line label in a box one slot below its last line', () => {
    const page = drawPage(box(TABLE_LEFT, BOX_TOP, TABLE_RIGHT, BOX_BOTTOM));
    const labels = [
      textLine('Account No. (Exclude Bank No.)', { x: 120, y: BOX_TOP + 10, width: 500 }),
      textLine('帳戶號碼 (不包括銀行編號)', { x: 120, y: BOX_TOP + 55, width: 400 }),
    ];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(slot.label).toBe('Account No. (Exclude Bank No.)');
    expect(slot.box.y).toBeGreaterThan(BOX_TOP + 95);
  });

  it('gives side-by-side boxes the space below their own label', () => {
    const page = drawPage(
      box(TABLE_LEFT, BOX_TOP, TABLE_SPLIT, BOX_BOTTOM),
      box(TABLE_SPLIT, BOX_TOP, TABLE_RIGHT, BOX_BOTTOM),
    );
    const labels = [
      textLine('Bank No. 銀行編號', { x: 120, y: BOX_TOP + 10, width: 250 }),
      textLine('Branch No. 分行號碼', { x: TABLE_SPLIT + 20, y: BOX_TOP + 10, width: 250 }),
    ];

    const slots = detectFieldSlots(page, labels);

    expect(labelsOf(slots)).toEqual(['Bank No. 銀行編號', 'Branch No. 分行號碼']);
    expect(rightEdge(slots[0]?.box ?? NAME_LABEL_BOX)).toBeLessThanOrEqual(TABLE_SPLIT);
    expect(slots[1]?.box.x).toBeGreaterThanOrEqual(TABLE_SPLIT);
    expect(slots.every((slot) => slot.box.y > BOX_TOP + 50)).toBe(true);
  });

  it('closes the box above a dashed line', () => {
    const page = drawPage(
      box(TABLE_LEFT, BOX_TOP, TABLE_RIGHT, DASHED_LINE_Y + 110),
      dashedLine(DASHED_LINE_Y, TABLE_LEFT + 6, TABLE_RIGHT - 6),
    );
    const labels = [
      textLine('Bank No. 銀行編號', { x: 120, y: BOX_TOP + 10, width: 250 }),
      textLine('Note the 3-digit Bank No. identifies your bank', { x: 120, y: 430, width: 1200 }),
      textLine('Please complete the Bank No. accurately', { x: 120, y: 470, width: 1100 }),
    ];

    const slots = detectFieldSlots(page, labels);

    expect(labelsOf(slots)).toEqual(['Bank No. 銀行編號']);
    expectNear(bottomEdge(slots[0]?.box ?? NAME_LABEL_BOX), DASHED_LINE_Y, 8);
  });

  it('uses the write-on line beside a label in a box', () => {
    const page = drawPage(singleRowBox, line([400, BOX_TOP + 50], [1000, BOX_TOP + 50]));
    const labels = [textLine('Document No.', { x: 120, y: BOX_TOP + 12, width: 200, height: 30 })];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expectNear(slot.box.x, 400, 8);
    expectNear(rightEdge(slot.box), 1000, 8);
  });

  it('gives a label followed by a unit the space after the unit', () => {
    const labels = [
      textLine('Upper Limit', { x: 120, y: BOX_TOP + 12, width: 250, height: 30 }),
      textLine('HKD', { x: 500, y: BOX_TOP + 12, width: 80, height: 30 }),
    ];

    const slots = detectFieldSlots(drawPage(singleRowBox), labels);

    expect(labelsOf(slots)).toEqual(['Upper Limit']);
    expect(slots[0]?.box.x).toBeGreaterThan(580);
    expect(rightEdge(slots[0]?.box ?? NAME_LABEL_BOX)).toBeLessThanOrEqual(TABLE_RIGHT);
  });

  it('ignores a label followed only by fill characters', () => {
    const labels = [
      textLine('Upper Limit', { x: 120, y: BOX_TOP + 12, width: 250, height: 30 }),
      textLine('______', { x: 500, y: BOX_TOP + 12, width: 80, height: 30 }),
    ];

    expect(detectFieldSlots(drawPage(singleRowBox), labels)).toEqual([]);
  });

  it('gives a row of tick boxes no text field after the options', () => {
    const page = drawPage(singleRowBox, checkbox(500, BOX_TOP + 18));
    const labels = [
      textLine('Account Type', { x: 120, y: BOX_TOP + 20, width: 250, height: 30 }),
      textLine('Personal', { x: 545, y: BOX_TOP + 20, width: 120, height: 30 }),
    ];

    const slots = detectFieldSlots(page, labels);

    expect(slots.map((slot) => [slot.fieldType, slot.box])).toEqual([
      ['choice', slots[0]?.options[0]?.box],
    ]);
    expect(optionLabelsOf(slots[0])).toEqual(['Personal']);
  });

  it('ignores the space below a label when a pattern is printed in it', () => {
    const page = drawPage(
      box(TABLE_LEFT, BOX_TOP, TABLE_SPLIT, BOX_BOTTOM),
      qrLikePattern(TABLE_LEFT + 100, BOX_TOP + 60),
    );
    const labels = [textLine('Internal use only', { x: 120, y: BOX_TOP + 10, width: 250 })];

    expect(detectFieldSlots(page, labels)).toEqual([]);
  });

  it('ignores a label above a page-wide divider', () => {
    const page = drawPage(line([40, 300], [NORMALISED_PAGE_WIDTH - 40, 300], BORDER));
    const labels = [textLine('ct', { x: 500, y: 150, width: 240, height: 170 })];

    expect(detectFieldSlots(page, labels)).toEqual([]);
  });
});

describe('detectFieldSlots with tick boxes', () => {
  it('makes a lone tick box a choice with one option', () => {
    const page = drawPage(checkbox(200, 300));
    const labels = [textLine('Personal 個人', { x: 245, y: 305, width: 150, height: 25 })];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(slot.fieldType).toBe('choice');
    expect(slot.options).toHaveLength(1);
    const option = slot.options[0];
    expect(option?.label).toBe('Personal 個人');
    expectNear(option?.box.x ?? 0, 200, 3);
    expectNear(option?.box.width ?? 0, CHECKBOX_SIDE_PX, 3);
    expect(slot.box).toEqual(option?.box);
  });

  it('makes the tick boxes in one cell one choice, in reading order', () => {
    const page = drawPage(
      box(TABLE_LEFT, BOX_TOP, TABLE_RIGHT, BOX_BOTTOM),
      checkbox(700, BOX_TOP + 21),
      checkbox(200, BOX_TOP + 20),
      checkbox(200, BOX_TOP + 90),
      checkbox(200, 900),
    );
    const labels = [
      textLine('Account Type', { x: 120, y: BOX_TOP + 22, width: 70, height: 25 }),
      textLine('Joint', { x: 745, y: BOX_TOP + 23, width: 100, height: 25 }),
      textLine('Personal', { x: 245, y: BOX_TOP + 22, width: 120, height: 25 }),
      textLine('Corporate', { x: 245, y: BOX_TOP + 92, width: 140, height: 25 }),
      textLine('Remarks', { x: 245, y: 902, width: 120, height: 25 }),
    ];

    const slots = detectFieldSlots(page, labels);

    expect(slots.map(optionLabelsOf)).toEqual([['Personal', 'Joint', 'Corporate'], ['Remarks']]);
    expect(labelsOf(slots)).toEqual(['Account Type', '']);
    expect(slots.every((slot) => slot.fieldType === 'choice')).toBe(true);
    const [choice] = slots;
    const [first, second, third] = choice?.options ?? [];
    expect(choice?.box.x).toBe(first?.box.x);
    expect(rightEdge(choice?.box ?? NAME_LABEL_BOX)).toBe(rightEdge(second?.box ?? NAME_LABEL_BOX));
    expect(bottomEdge(choice?.box ?? NAME_LABEL_BOX)).toBe(
      bottomEdge(third?.box ?? NAME_LABEL_BOX),
    );
  });

  it('does not take a square character beside other print for a tick box', () => {
    const neighbourLeft = 200 + CHECKBOX_SIDE_PX + Math.floor(MIN_TICK_BOX_CLEARANCE_PX / 2);
    const page = drawPage(
      checkbox(200, 300),
      filledBlock(neighbourLeft, 305, neighbourLeft + 20, 330),
    );
    const labels = [textLine('口語', { x: 245, y: 305, width: 60, height: 25 })];

    expect(detectFieldSlots(page, labels)).toEqual([]);
  });

  it('labels a tick box with the top line of bilingual option text', () => {
    const labels = [
      textLine('Passport', { x: 245, y: 298, width: 120, height: 20 }),
      textLine('護照', { x: 243, y: 322, width: 50, height: 25 }),
    ];

    const slots = detectFieldSlots(drawPage(checkbox(200, 300)), labels);

    expect(slots.flatMap(optionLabelsOf)).toEqual(['Passport']);
  });

  it.each([
    ['no text beside it', []],
    ['logo text', [textLine('ct', { x: 245, y: 240, width: 240, height: 170 })]],
    ['a printed letter', [textLine('OK', { x: 190, y: 295, width: 300, height: 45 })]],
    ['fill characters only', [textLine('______', { x: 245, y: 305, width: 150, height: 25 })]],
  ])('ignores a square with %s', (_description, labels) => {
    expect(detectFieldSlots(drawPage(checkbox(200, 300)), labels)).toEqual([]);
  });

  it('keeps a tick box whose option text is printed close beside it', () => {
    const page = drawPage(checkbox(200, 300), textBlock(200 + CHECKBOX_SIDE_PX + 7, 308, 19));
    const labels = [textLine('HKID Card', { x: 241, y: 308, width: 150, height: 19 })];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(optionLabelsOf(slot)).toEqual(['HKID Card']);
  });

  it('does not take a square starting a line of text as tall as itself for a tick box', () => {
    const page = drawPage(
      checkbox(200, 300),
      textBlock(200 + CHECKBOX_SIDE_PX + 7, 300, CHECKBOX_SIDE_PX),
    );
    const labels = [textLine('口語', { x: 241, y: 300, width: 60, height: CHECKBOX_SIDE_PX })];

    expect(detectFieldSlots(page, labels)).toEqual([]);
  });

  it('makes tick boxes on one open row one choice named by the question on their left', () => {
    const page = drawPage(checkbox(400, 300), checkbox(600, 300), checkbox(800, 300));
    const labels = [
      textLine('Title', { x: 100, y: 305, width: 150, height: 25 }),
      textLine('Mr', { x: 445, y: 305, width: 60, height: 25 }),
      textLine('Ms', { x: 645, y: 305, width: 60, height: 25 }),
      textLine('Dr', { x: 845, y: 305, width: 60, height: 25 }),
    ];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(slot.label).toBe('Title');
    expect(optionLabelsOf(slot)).toEqual(['Mr', 'Ms', 'Dr']);
  });

  it('groups tick boxes stacked under a question until the next question', () => {
    const page = drawPage(...[300, 400, 500, 640].map((boxY) => checkbox(120, boxY)));
    const labels = [
      textLine('My Tax Residence is', { x: 100, y: 250, width: 400, height: 25 }),
      textLine('(i)', { x: 165, y: 305, width: 40, height: 25 }),
      textLine('(ii)', { x: 165, y: 405, width: 40, height: 25 }),
      textLine('(iii)', { x: 165, y: 505, width: 40, height: 25 }),
      textLine('Do you agree', { x: 100, y: 590, width: 300, height: 25 }),
      textLine('Yes', { x: 165, y: 645, width: 60, height: 25 }),
    ];

    const slots = detectFieldSlots(page, labels);

    expect(slots.map((slot) => [slot.label, optionLabelsOf(slot)])).toEqual([
      ['My Tax Residence is', ['(i)', '(ii)', '(iii)']],
      ['Do you agree', ['Yes']],
    ]);
  });

  it('names a row of tick boxes by its question, English line above the Chinese', () => {
    const englishLine = textLine('District Area', { x: 100, y: 230, width: 150, height: 25 });
    const chineseLine = textLine('區域', { x: 100, y: 258, width: 60, height: 25 });
    const labels = [
      englishLine,
      chineseLine,
      textLine('Hong Kong', { x: 445, y: 305, width: 120, height: 25 }),
      textLine('Kowloon', { x: 645, y: 305, width: 120, height: 25 }),
    ];

    const page = drawPage(checkbox(400, 300), checkbox(600, 300));

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(slot.label).toBe('區域');
    expect(slot.labelBox?.y).toBe(englishLine.box.y);
    expect(slot.labelBox === null ? null : bottomEdge(slot.labelBox)).toBe(
      bottomEdge(chineseLine.box),
    );
  });
});

describe('detectFieldSlots with labels and lines', () => {
  it('gives a colon label without rules the space until the next text', () => {
    const labels = [
      textLine('签署日期 Signed Date:', { x: 100, y: 900, width: 360 }),
      textLine('Page 1', { x: 1300, y: 905, width: 120 }),
    ];

    const slot = onlySlot(detectFieldSlots(whitePage(), labels));

    expect(slot.box.x).toBeGreaterThan(460);
    expect(rightEdge(slot.box)).toBeLessThan(1300);
  });

  it('extends a colon label slot to the page margin when the row is empty', () => {
    const slots = detectFieldSlots(whitePage(), [
      textLine('Remarks:', { x: 100, y: 900, width: 150 }),
    ]);

    expect(rightEdge(slots[0]?.box ?? NAME_LABEL_BOX)).toBe(
      NORMALISED_PAGE_WIDTH - PAGE_MARGIN_PX - 6,
    );
  });

  it('finds no fields for headings and cramped labels', () => {
    const labels = [
      textLine('APPLICATION FORM', { x: 100, y: 80, width: 600 }),
      textLine('Tel:', { x: 100, y: 900, width: 60 }),
      textLine('Fax', { x: 200, y: 900, width: 60 }),
    ];

    expect(detectFieldSlots(whitePage(), labels)).toEqual([]);
  });

  it('gives a two-line label in a label column the distant line on its row', () => {
    const englishLine = textLine('Flat / Room', { x: 100, y: 280, width: 150, height: 20 });
    const chineseLine = textLine('單位', { x: 100, y: 304, width: 100, height: 22 });

    const slot = onlySlot(
      detectFieldSlots(drawPage(line([500, 330], [1400, 330])), [englishLine, chineseLine]),
    );

    expectNear(slot.box.x, 500, 8);
    expectNear(rightEdge(slot.box), 1400, 8);
    expect(slot.labelBox?.y).toBe(englishLine.box.y);
    expect(slot.labelBox === null ? null : bottomEdge(slot.labelBox)).toBe(
      bottomEdge(chineseLine.box),
    );
  });

  it('gives a distant line to the text printed just before it', () => {
    const labels = [
      textLine('Flat / Room', { x: 100, y: 304, width: 150, height: 22 }),
      textLine('Floor', { x: 550, y: 304, width: 80, height: 22 }),
    ];

    const slot = onlySlot(detectFieldSlots(drawPage(line([700, 330], [1400, 330])), labels));

    expect(slot.label).toBe('Floor');
  });

  it('does not take a distant box border on the label row for its write-on line', () => {
    const labels = [
      textLine('Direct Debit Authorization', { x: 100, y: 300, width: 300, height: 25 }),
    ];

    expect(detectFieldSlots(drawPage(box(900, 200, 1400, 330)), labels)).toEqual([]);
  });

  it('does not take a separator printed on a write-on line for a label', () => {
    const labels = [
      textLine('/', { x: 550, y: 298, width: 15, height: 30 }),
      textLine('Date of Birth', { x: 100, y: 300, width: 200, height: 25 }),
    ];

    const slot = onlySlot(detectFieldSlots(drawPage(line([400, 330], [1000, 330])), labels));

    expect(slot.label).toBe('Date of Birth');
    expectNear(slot.box.x, 400, 8);
  });

  it.each([
    ['a label under a longer line', 100, 1],
    ['a heading as wide as the line above it', 560, 0],
  ])('gives %s the space above the line', (_description, labelWidth, expectedSlotCount) => {
    const labels = [textLine('Name', { x: 900, y: 410, width: labelWidth, height: 22 })];

    const slots = detectFieldSlots(drawPage(line([900, 400], [1500, 400])), labels);

    expect(slots).toHaveLength(expectedSlotCount);
    for (const slot of slots) {
      expectNear(slot.box.x, 900, 8);
      expectNear(rightEdge(slot.box), 1500, 8);
      expectNear(bottomEdge(slot.box), 402, 4);
    }
  });

  it('gives a date cell the space above its write-on line, not after the hint', () => {
    const page = drawPage(box(TABLE_LEFT, BOX_TOP, 800, BOX_BOTTOM), line([230, 400], [740, 400]));
    const labels = [
      textLine('Date', { x: 110, y: 310, width: 80, height: 22 }),
      textLine('DD / MM / YYYY', { x: 350, y: 408, width: 200, height: 20 }),
    ];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expect(slot.label).toBe('Date');
    expectNear(slot.box.x, 230, 8);
    expectNear(rightEdge(slot.box), 740, 8);
    expect(slot.box.y).toBeGreaterThan(332);
    expectNear(bottomEdge(slot.box), 402, 4);
  });
});

const TALL_BOX_BOTTOM = BOX_TOP + 250;
const LABEL_HEIGHT = 30;
const PAGE_WIDE_BOX_RIGHT = NORMALISED_PAGE_WIDTH - TABLE_LEFT;
const DATE_HINT = 'DD / MM / YYYY';
const DATE_HINT_SCALE = 0.7;

const labelAboveBox = (gap: number): TextLine[] => [
  textLine('Signature', {
    x: 120,
    y: BOX_TOP - gap - LABEL_HEIGHT,
    width: 200,
    height: LABEL_HEIGHT,
  }),
];

const dateHint = (baselineY: number): Draw =>
  text(DATE_HINT, [TABLE_LEFT + 15, baselineY], { scale: DATE_HINT_SCALE });

// OpenCV's getTextSize (missing from the JS build): Hershey Simplex is 21 font units from cap
// line to base line, scaled, plus half the stroke thickness.
const HERSHEY_SIMPLEX_CAP_TO_BASE_UNITS = 21;

const measureHintTop = (baselineY: number): number => {
  const textHeight = Math.round(
    HERSHEY_SIMPLEX_CAP_TO_BASE_UNITS * DATE_HINT_SCALE + Math.floor((THIN + 1) / 2),
  );
  return baselineY - textHeight;
};

describe('detectFieldSlots with labels above boxes', () => {
  it('gives a label just above a box the empty box rather than its top border', () => {
    const page = drawPage(box(TABLE_LEFT, BOX_TOP, TABLE_SPLIT, TALL_BOX_BOTTOM));

    const slot = onlySlot(detectFieldSlots(page, labelAboveBox(10)));

    expect(slot.label).toBe('Signature');
    expectNear(slot.box.x, TABLE_LEFT, 8);
    expectNear(rightEdge(slot.box), TABLE_SPLIT, 8);
    expectNear(slot.box.y, BOX_TOP, 8);
    expectNear(bottomEdge(slot.box), TALL_BOX_BOTTOM, 8);
  });

  it('gives a label above a box with a printed date hint the space above the hint', () => {
    const hintBaselineY = TALL_BOX_BOTTOM - 10;
    const page = drawPage(
      box(TABLE_LEFT, BOX_TOP, TABLE_SPLIT, TALL_BOX_BOTTOM),
      dateHint(hintBaselineY),
    );

    const slot = onlySlot(detectFieldSlots(page, labelAboveBox(10)));

    expectNear(slot.box.y, BOX_TOP, 8);
    expect(bottomEdge(slot.box)).toBeLessThanOrEqual(measureHintTop(hintBaselineY));
  });

  it.each([
    ['too far above', MAX_LABEL_ABOVE_BOX_GAP_PX + 10, TALL_BOX_BOTTOM],
    ['above a box too short', 10, BOX_TOP + Math.floor(MIN_ANSWER_SPACE_HEIGHT_PX / 2)],
  ])('ignores a label %s', (_description, gap, boxBottom) => {
    const page = drawPage(box(TABLE_LEFT, BOX_TOP, PAGE_WIDE_BOX_RIGHT, boxBottom));

    expect(detectFieldSlots(page, labelAboveBox(gap))).toEqual([]);
  });
});

/** A slanted stroke inks every row of the text's height without looking like a ruled line. */
function textBlock(x: number, y: number, height: number): Draw {
  return line([x, y], [x + 30, y + height]);
}

const DATA_TABLE_HEADING_BOTTOM = 380;
const DATA_TABLE_ROW_HEIGHT = 80;
const DATA_TABLE_ROW_COUNT = 3;
const DATA_TABLE_COLUMNS: [number, number][] = [
  [TABLE_LEFT, TABLE_SPLIT],
  [TABLE_SPLIT, TABLE_RIGHT],
];

const dataTable: Draw = (canvas) => {
  for (const [columnLeft, columnRight] of DATA_TABLE_COLUMNS) {
    box(columnLeft, BOX_TOP, columnRight, DATA_TABLE_HEADING_BOTTOM)(canvas);
    for (let row = 0; row < DATA_TABLE_ROW_COUNT; row += 1) {
      const top = DATA_TABLE_HEADING_BOTTOM + row * DATA_TABLE_ROW_HEIGHT;
      box(columnLeft, top, columnRight, top + DATA_TABLE_ROW_HEIGHT)(canvas);
    }
  }
};

describe('detectFieldSlots with printed tables', () => {
  it('makes each empty row under a table heading a field named by the heading', () => {
    const page = drawPage(dataTable, box(TABLE_LEFT, 700, TABLE_SPLIT, 780));
    const headings = [
      textLine('Country', { x: 120, y: 320, width: 150, height: 25 }),
      textLine('TIN', { x: 620, y: 320, width: 60, height: 25 }),
    ];

    const slots = detectFieldSlots(page, headings);

    expect(slots).toHaveLength(DATA_TABLE_ROW_COUNT * DATA_TABLE_COLUMNS.length);
    expect(slots.slice(0, 2).map((slot) => slot.labelBox)).toEqual(
      headings.map((heading) => heading.box),
    );
    expect(slots.every((slot) => slot.box.y > DATA_TABLE_HEADING_BOTTOM)).toBe(true);
    expect(slots.every((slot) => bottomEdge(slot.box) < 700)).toBe(true);
  });

  it.each([
    [
      'text centred in its cell',
      400,
      [textLine('The eMPF Platform', { x: 120, y: 335, width: 250, height: 25 })],
    ],
    [
      'a spaced-out list in one cell',
      600,
      [
        textLine('1. Hotline', { x: 120, y: 310, width: 250, height: 25 }),
        textLine('2. Email', { x: 120, y: 360, width: 250, height: 25 }),
        textLine('3. Fax', { x: 120, y: 410, width: 250, height: 25 }),
      ],
    ],
    [
      'a row of a printed timetable',
      370,
      [
        textLine('Monday to Friday', { x: 120, y: 320, width: 250, height: 25 }),
        textLine('9:00 am - 6:00 pm', { x: 600, y: 320, width: 250, height: 25 }),
        textLine('Closed', { x: 900, y: 320, width: 100, height: 25 }),
      ],
    ],
  ])('finds no fields in %s', (_description, cellBottom, labels) => {
    const page = drawPage(box(TABLE_LEFT, BOX_TOP, TABLE_RIGHT, cellBottom));

    expect(detectFieldSlots(page, labels)).toEqual([]);
  });
});

describe('parseLabelCandidate', () => {
  it('ends the label before underscores inside the text box', () => {
    const candidate = parseLabelCandidate(textLine('Name:_____', { x: 100, y: 0, width: 200 }));

    expect(candidate).toMatchObject({ label: 'Name', hasColon: true, textEndX: 200 });
  });

  it('does not take fill characters alone for a label', () => {
    expect(parseLabelCandidate(textLine('______', { x: 0, y: 0, width: 100 }))).toBeNull();
  });

  it('treats an unread text line as an unnamed label ending at its box', () => {
    const candidate = parseLabelCandidate(textLine('', { x: 100, y: 0, width: 200 }));

    expect(candidate).toMatchObject({ label: '', hasColon: false, textEndX: 300 });
  });

  it('counts Chinese characters as twice as wide as Latin ones', () => {
    const candidate = parseLabelCandidate(textLine('姓名:__', { x: 0, y: 0, width: 70 }));

    expect(candidate).toMatchObject({ label: '姓名', hasColon: true, textEndX: 50 });
  });
});

describe('findPrintedTextLines', () => {
  it('finds printed text lines but not tick boxes, thin strokes or tall marks', () => {
    const page = drawPage(
      text('Name', [100, 235], { scale: 1.2, thickness: BORDER }),
      checkbox(100 - 12 - CHECKBOX_SIDE_PX, 200),
      line([600, 210], [600, 225]),
      qrLikePattern(900, 150),
    );

    const lines = findPrintedTextLines(page);

    expect(lines).toHaveLength(1);
    const [found] = lines;
    expect(found?.text).toBe('');
    expectNear(found?.box.x ?? 0, 100, 3);
    expectNear(found === undefined ? 0 : bottomEdge(found.box), 235, 5);
  });
});

describe('openCvFieldDetector', () => {
  it('finds a choice and its options without reading labels', () => {
    const page = drawPage(
      singleRowBox,
      text('Type', [120, BOX_TOP + 45]),
      checkbox(500, BOX_TOP + 18),
      text('Yes', [550, BOX_TOP + 45]),
      checkbox(200, 900),
      text('No', [250, 927]),
    );

    const slots = openCvFieldDetector.detectFields(page);

    expect(slots.map((slot) => [slot.label, optionLabelsOf(slot)])).toEqual([
      ['', ['']],
      ['', ['']],
    ]);
  });

  it('finds the answer space without reading its label', () => {
    const slot = onlySlot(openCvFieldDetector.detectFields(makeBlankForm()));

    expect(slot.label).toBe('');
    expect(slot.box.x).toBeGreaterThanOrEqual(NAME_UNDERLINE_LEFT - 5);
    expectNear(rightEdge(slot.box), NAME_UNDERLINE_RIGHT, 5);
    expect(slot.box.y).toBeLessThan(NAME_UNDERLINE_Y);
  });
});

const SIGNATURE_LABEL_BOX: BoundingBox = {
  x: TABLE_LEFT + 10,
  y: BOX_TOP + 8,
  width: 400,
  height: 34,
};

const signatureCell: Draw = (canvas) => {
  box(TABLE_LEFT, BOX_TOP, TABLE_SPLIT, BOX_BOTTOM)(canvas);
  text('Signature', [TABLE_LEFT + 15, BOX_TOP + 35])(canvas);
};

const cellFilledWithPrint: Draw = (canvas) => {
  signatureCell(canvas);
  qrLikePattern(TABLE_LEFT + 100, BOX_TOP + 60)(canvas);
};

describe('refineDetectedSlots', () => {
  it.each([
    ['with room below its label', signatureCell, { right: TABLE_SPLIT, bottom: BOX_BOTTOM }],
    [
      'too short for an answer below its label',
      singleRowBox,
      { right: TABLE_RIGHT, bottom: SINGLE_ROW_BOX_BOTTOM },
    ],
    ['printed on below its label', cellFilledWithPrint, { right: TABLE_SPLIT, bottom: BOX_BOTTOM }],
  ])('fills a cell %s border to border, label included', (_description, cell, edges) => {
    const slot = createDetectedSlot('Signature', SIGNATURE_LABEL_BOX);

    const [refined] = refineDetectedSlots(drawPage(cell), [slot]);

    const refinedBox = refined?.box ?? SIGNATURE_LABEL_BOX;
    expectNear(refinedBox.x, TABLE_LEFT, CELL_EDGE_TOLERANCE_PX);
    expectNear(refinedBox.y, BOX_TOP, CELL_EDGE_TOLERANCE_PX);
    expectNear(rightEdge(refinedBox), edges.right, CELL_EDGE_TOLERANCE_PX);
    expectNear(bottomEdge(refinedBox), edges.bottom, CELL_EDGE_TOLERANCE_PX);
  });

  it('keeps each field to its own part of a cell holding several fields', () => {
    const hintBaselineY = BOX_BOTTOM - 8;
    const dateSlot = createDetectedSlot('Date', SIGNATURE_LABEL_BOX);
    const otherSlot = createDetectedSlot('Remarks', { x: 520, y: BOX_TOP + 8, width: 60, height: 30 });

    const [refined] = refineDetectedSlots(drawPage(signatureCell, dateHint(hintBaselineY)), [
      dateSlot,
      otherSlot,
    ]);

    const refinedBox = refined?.box ?? SIGNATURE_LABEL_BOX;
    expect(refinedBox.y).toBeGreaterThanOrEqual(bottomEdge(SIGNATURE_LABEL_BOX));
    expect(bottomEdge(refinedBox)).toBeLessThanOrEqual(measureHintTop(hintBaselineY));
    expect(refinedBox.height).toBeGreaterThanOrEqual(MIN_ANSWER_SPACE_HEIGHT_PX);
  });

  it('keeps a box not inside a cell', () => {
    const slot = createDetectedSlot('Name', SIGNATURE_LABEL_BOX);

    expect(refineDetectedSlots(drawPage(), [slot])).toEqual([slot]);
  });

  it('keeps a choice in a cell on its tick squares', () => {
    const option: DetectedOption = {
      label: 'Personal',
      box: { x: 200, y: 360, width: CHECKBOX_SIDE_PX, height: CHECKBOX_SIDE_PX },
      labelBox: null,
    };
    const slot = createDetectedSlot('Account Type', option.box, {
      fieldType: 'choice',
      options: [option],
    });

    const [refined] = refineDetectedSlots(drawPage(signatureCell, checkbox(200, 360)), [slot]);

    expectNear(refined?.box.x ?? 0, 200, 3);
    expectNear(refined?.box.width ?? 0, CHECKBOX_SIDE_PX, 3);
  });

  it('snaps choice options onto the nearest tick squares', () => {
    const personal: DetectedOption = {
      label: 'Personal',
      box: { x: 245, y: 305, width: 150, height: 25 },
      labelBox: null,
    };
    const joint: DetectedOption = {
      label: 'Joint',
      box: { x: 545, y: 305, width: 120, height: 25 },
      labelBox: null,
    };
    const remarks: DetectedOption = {
      label: 'Remarks',
      box: { x: 900, y: 900, width: 30, height: 30 },
      labelBox: null,
    };
    const slot = createDetectedSlot(
      'Account Type',
      { x: 200, y: 300, width: 700, height: 630 },
      { fieldType: 'choice', options: [personal, joint, remarks] },
    );

    const [refined] = refineDetectedSlots(drawPage(checkbox(200, 300), checkbox(500, 300)), [slot]);

    const snappedBoxes = (refined?.options ?? []).map((option) => option.box);
    const [personalBox, jointBox, remarksBox] = snappedBoxes;
    expectNear(personalBox?.x ?? 0, 200, 3);
    expectNear(personalBox?.width ?? 0, CHECKBOX_SIDE_PX, 3);
    expectNear(jointBox?.x ?? 0, 500, 3);
    expect(remarksBox).toEqual(remarks.box);
    expect(refined?.box.x).toBe(personalBox?.x);
    expect(refined === undefined ? null : bottomEdge(refined.box)).toBe(
      remarksBox === undefined ? undefined : bottomEdge(remarksBox),
    );
  });
});

const CHARACTER_BOX_WIDTH = 40;
const CHARACTER_BOX_TOP = 300;
const CHARACTER_BOX_BOTTOM = 360;

const characterBoxes =
  (left: number, count: number): Draw =>
  (canvas) => {
    for (let index = 0; index < count; index += 1) {
      const boxLeft = left + index * CHARACTER_BOX_WIDTH;
      box(boxLeft, CHARACTER_BOX_TOP, boxLeft + CHARACTER_BOX_WIDTH, CHARACTER_BOX_BOTTOM, THIN)(
        canvas,
      );
    }
  };

describe('detectFieldSlots with character boxes and open lines', () => {
  it('makes a run of empty character boxes one answer until a printed box', () => {
    const percentBoxLeft = 400 + 3 * CHARACTER_BOX_WIDTH;
    const page = drawPage(
      box(TABLE_LEFT, CHARACTER_BOX_TOP, TABLE_RIGHT, CHARACTER_BOX_BOTTOM, THIN),
      line([380, CHARACTER_BOX_TOP], [380, CHARACTER_BOX_BOTTOM]),
      characterBoxes(400, 5),
      line([percentBoxLeft + 12, 345], [percentBoxLeft + 28, 315]),
    );
    const labels = [
      textLine('Fund', { x: 120, y: 315, width: 100, height: 25 }),
      textLine('Internal use', { x: 900, y: 315, width: 200, height: 25 }),
    ];

    const slot = onlySlot(detectFieldSlots(page, labels));

    expectNear(slot.box.x, 400, 4);
    expect(rightEdge(slot.box)).toBeLessThan(percentBoxLeft);
    expect(slot.labelBox).toEqual(labels[0]?.box);
  });

  it('makes a second write-on line after a label its own answer', () => {
    const page = drawPage(line([400, 400], [520, 400]), line([600, 400], [1000, 400]));
    const label = textLine('Mobile Phone No.', { x: 100, y: 372, width: 250, height: 25 });

    const slots = detectFieldSlots(page, [label]);

    expect(slots).toHaveLength(2);
    const [first, second] = slots;
    expectNear(first?.box.x ?? 0, 400, 2);
    expectNear(second?.box.x ?? 0, 600, 2);
    expectNear(second === undefined ? 0 : rightEdge(second.box), 1000, 2);
    expect(second?.labelBox).toEqual(label.box);
  });

  it('makes a line printed under its question an answer named by the question', () => {
    const question = textLine('Name of My Elected Scheme', {
      x: 100,
      y: 300,
      width: 400,
      height: 25,
    });

    const slot = onlySlot(detectFieldSlots(drawPage(line([100, 400], [1300, 400])), [question]));

    expectNear(slot.box.x, 100, 2);
    expectNear(bottomEdge(slot.box), 402, 2);
    expect(slot.labelBox).toEqual(question.box);
  });

  it('does not take an underlined heading for an answer', () => {
    const heading = textLine('Reminders Before Consolidating', {
      x: 100,
      y: 370,
      width: 440,
      height: 28,
    });

    expect(detectFieldSlots(drawPage(line([100, 400], [600, 400])), [heading])).toEqual([]);
  });

  it('does not take a line just under a black bar for an answer', () => {
    const page = drawPage(filledBlock(800, 358, 1300, 388), line([800, 400], [1300, 400]));

    expect(detectFieldSlots(page, [])).toEqual([]);
  });

  it('starts the answer below a caption printed in its upper part', () => {
    const labels = [
      textLine('Daytime Phone No.', { x: 100, y: 393, width: 300, height: 47 }),
      textLine('(Country / Area Code)', { x: 450, y: 362, width: 300, height: 20 }),
    ];

    const slot = onlySlot(detectFieldSlots(drawPage(line([450, 440], [1000, 440])), labels));

    expect(slot.box.y).toBeGreaterThanOrEqual(382);
    expectNear(bottomEdge(slot.box), 442, 2);
  });
});
