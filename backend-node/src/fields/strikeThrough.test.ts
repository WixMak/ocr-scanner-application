import type { BoundingBox } from '../shared/schemas.js';
import {
  NAME_ANSWER_BOX,
  drawLine,
  drawOn,
  drawText,
  makeBlankForm,
  type Point,
} from '../test/forms.js';
import { cv } from '../shared/openCv.js';
import { findPrintedInk } from './ink.js';
import { cropBox } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';
import { hasStrikeThroughLine } from './strikeThrough.js';

const CROP_MARGIN_PX = 8;
const HANDWRITING = { thickness: 3 };
// Forms are filled in with block capitals and digits.
const WRITTEN_NAME = 'CHAN TAI MAN';
const NAME_BASELINE: Point = [360, 228];
const NAME_STRIKE: [Point, Point] = [
  [355, 214],
  [600, 210],
];
const NAME_UNDERLINE: [Point, Point] = [
  [355, 233],
  [600, 233],
];
// A three-cell comb like a bank number box: printed dividers with a printed bottom rule.
const COMB_BOX: BoundingBox = { x: 318, y: 166, width: 200, height: 77 };
const COMB_LEFT = 340;
const COMB_CELL_WIDTH_PX = 40;
const COMB_CELL_COUNT = 3;
const COMB_TOP = 200;
const COMB_BOTTOM = 238;
const COMB_STRIKE: [Point, Point] = [
  [COMB_LEFT + 4, 222],
  [COMB_LEFT + COMB_CELL_WIDTH_PX * COMB_CELL_COUNT - 4, 218],
];

const checkField = (blankForm: Raster, filledForm: Raster, box: BoundingBox): boolean =>
  hasStrikeThroughLine({
    filledCrop: cropBox(filledForm, box, CROP_MARGIN_PX),
    blankCrop: cropBox(blankForm, box, CROP_MARGIN_PX),
    printedInkCrop: cropBox(findPrintedInk(blankForm), box, CROP_MARGIN_PX),
  });

const writeName = (page: Raster): Raster =>
  drawOn(page, (canvas) => drawText(canvas, WRITTEN_NAME, NAME_BASELINE, { scale: 1.2, ...HANDWRITING }));

const drawStroke = (page: Raster, [start, end]: [Point, Point]): Raster =>
  drawOn(page, (canvas) => drawLine(canvas, start, end, HANDWRITING));

const makeCombForm = (): Raster =>
  drawOn(makeBlankForm(), (canvas) => {
    const combRight = COMB_LEFT + COMB_CELL_WIDTH_PX * COMB_CELL_COUNT;
    drawLine(canvas, [COMB_LEFT, COMB_BOTTOM], [combRight, COMB_BOTTOM], { thickness: 2 });
    for (let cell = 0; cell <= COMB_CELL_COUNT; cell += 1) {
      const dividerX = COMB_LEFT + cell * COMB_CELL_WIDTH_PX;
      drawLine(canvas, [dividerX, COMB_TOP], [dividerX, COMB_BOTTOM], { thickness: 2 });
    }
  });

const writeInComb = (page: Raster, digits: string): Raster =>
  drawOn(page, (canvas) => {
    Array.from(digits).forEach((digit, cell) => {
      drawText(canvas, digit, [COMB_LEFT + cell * COMB_CELL_WIDTH_PX + 10, COMB_BOTTOM - 6], {
        font: cv.FONT_HERSHEY_SCRIPT_SIMPLEX,
        scale: 1.2,
        thickness: 3,
      });
    });
  });

describe('hasStrikeThroughLine', () => {
  it('finds a line drawn through written words', () => {
    const blankForm = makeBlankForm();
    const struckOut = drawStroke(writeName(blankForm), NAME_STRIKE);

    expect(checkField(blankForm, struckOut, NAME_ANSWER_BOX)).toBe(true);
  });

  it('finds a line drawn through digits across the printed dividers of a comb', () => {
    const blankForm = makeCombForm();
    const struckOut = drawStroke(writeInComb(blankForm, '011'), COMB_STRIKE);

    expect(checkField(blankForm, struckOut, COMB_BOX)).toBe(true);
  });

  it.each([
    ['plain writing', (blankForm: Raster) => writeName(blankForm)],
    [
      'underlined writing',
      (blankForm: Raster) => drawStroke(writeName(blankForm), NAME_UNDERLINE),
    ],
    ['a line with no writing around it', (blankForm: Raster) => drawStroke(blankForm, NAME_STRIKE)],
    ['a blank field', (blankForm: Raster) => blankForm],
  ])('finds nothing in %s', (_case, fill) => {
    const blankForm = makeBlankForm();

    expect(checkField(blankForm, fill(blankForm), NAME_ANSWER_BOX)).toBe(false);
  });

  it('finds nothing in digits written in a comb', () => {
    const blankForm = makeCombForm();

    expect(checkField(blankForm, writeInComb(blankForm, '011'), COMB_BOX)).toBe(false);
  });

  it('finds nothing in an empty crop', () => {
    const empty = cropBox(makeBlankForm(), { x: 0, y: 0, width: 1, height: 1 });

    expect(hasStrikeThroughLine({ filledCrop: { ...empty, width: 0, height: 0, data: new Uint8Array() }, blankCrop: empty, printedInkCrop: empty })).toBe(false);
  });
});
