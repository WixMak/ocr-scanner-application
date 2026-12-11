import { rightEdge } from '../shared/boundingBox.js';
import type { BoundingBox } from '../shared/schemas.js';
import {
  HANDWRITING_INK,
  NAME_LABEL_BOX,
  NAME_UNDERLINE_LEFT,
  NAME_UNDERLINE_RIGHT,
  NAME_UNDERLINE_Y,
  WHITE_LEVEL,
  drawLine,
  drawOn,
  drawRectangle,
  drawText,
  makeBlankForm,
  shiftPage,
  whitePage,
  writeOnForm,
  type Point,
} from '../test/forms.js';
import {
  countWrittenInk,
  coverPrintedText,
  eraseFormPrint,
  erasePrintedInk,
  findPrintedInk,
  findPrintedLineMargin,
  findPrintedLines,
  findPrintedMarks,
  hasAddedInk,
  hasWritingLeft,
  leaveOutPrintedLines,
} from './ink.js';
import { cropBox } from '../pages/page.js';
import { countNonZero, createRaster, sliceRaster, type Raster } from '../shared/raster.js';

const NAME_SLOT: BoundingBox = { x: 330, y: 170, width: 860, height: 75 };
const LABEL_AND_ANSWER: BoundingBox = { x: 90, y: 170, width: 1120, height: 90 };

const shiftSlightly = (image: Raster): Raster => shiftPage(image, [2, 3]);

const isAllWhite = (image: Raster): boolean => image.data.every((value) => value === WHITE_LEVEL);

describe('hasAddedInk', () => {
  it('detects handwriting added to a blank field', () => {
    const blankForm = makeBlankForm();
    const filled = writeOnForm(blankForm, 'Chan');

    expect(hasAddedInk(cropBox(filled, NAME_SLOT), cropBox(blankForm, NAME_SLOT))).toBe(true);
  });

  it('finds no added ink in a blank field with an underline', () => {
    const blankCrop = cropBox(makeBlankForm(), NAME_SLOT);

    expect(hasAddedInk({ ...blankCrop, data: blankCrop.data.slice() }, blankCrop)).toBe(false);
  });

  it('finds no ink in an empty crop', () => {
    const empty = createRaster(0, 0, 3);

    expect(countWrittenInk(empty)).toBe(0);
    expect(hasAddedInk(empty, empty)).toBe(false);
  });
});

describe('hasWritingLeft', () => {
  const eraseBlankForm = (filled: Raster): Raster =>
    erasePrintedInk(cropBox(filled, NAME_SLOT), cropBox(findPrintedInk(makeBlankForm()), NAME_SLOT));

  it('finds the handwriting left once the print is erased', () => {
    expect(hasWritingLeft(eraseBlankForm(writeOnForm(makeBlankForm(), 'Chan')))).toBe(true);
  });

  it('finds nothing left in a blank field, even slightly misaligned', () => {
    expect(hasWritingLeft(eraseBlankForm(shiftSlightly(makeBlankForm())))).toBe(false);
  });

  it('finds nothing in an empty crop', () => {
    expect(hasWritingLeft(createRaster(0, 0, 3))).toBe(false);
  });
});

describe('countWrittenInk', () => {
  it('does not count a printed underline as writing', () => {
    const underlineStrip = cropBox(makeBlankForm(), {
      x: 330,
      y: NAME_UNDERLINE_Y - 30,
      width: 860,
      height: 40,
    });

    expect(countWrittenInk(underlineStrip)).toBe(0);
  });
});

describe('coverPrintedText', () => {
  const LABEL_CROP_MARGIN_PX = 8;
  const LABEL_SHIFT: [number, number] = [6, 0];

  it('erases a printed label the scan moved further than the print margin', () => {
    const blankForm = makeBlankForm();
    const printedInk = findPrintedInk(blankForm);
    const shiftedScan = cropBox(shiftPage(blankForm, LABEL_SHIFT), NAME_LABEL_BOX, LABEL_CROP_MARGIN_PX);
    const eraseWith = (mask: Raster): Raster =>
      erasePrintedInk(shiftedScan, cropBox(mask, NAME_LABEL_BOX, LABEL_CROP_MARGIN_PX));

    expect(isAllWhite(eraseWith(printedInk))).toBe(false);
    expect(isAllWhite(eraseWith(coverPrintedText(printedInk, [NAME_LABEL_BOX])))).toBe(true);
  });

  it('covers a line at the page edge only up to the edge, leaving the given mask alone', () => {
    const printMarginPx = 4;
    const mask = createRaster(20, 10, 1);
    const lineOverEdge: BoundingBox = { x: 15, y: 5, width: 10, height: 10 };

    const covered = coverPrintedText(mask, [lineOverEdge]);

    const coveredColumns = mask.width - (lineOverEdge.x - printMarginPx);
    const coveredRows = mask.height - (lineOverEdge.y - printMarginPx);
    expect(countNonZero(covered)).toBe(coveredColumns * coveredRows);
    expect(countNonZero(mask)).toBe(0);
  });
});

describe('erasePrintedInk', () => {
  it('leaves only the handwriting', () => {
    const blankForm = makeBlankForm();
    const printedInk = cropBox(findPrintedInk(blankForm), LABEL_AND_ANSWER);
    const filled = shiftSlightly(writeOnForm(blankForm, 'Chan'));

    const handwritingOnly = erasePrintedInk(cropBox(filled, LABEL_AND_ANSWER), printedInk);

    const labelRight = rightEdge(NAME_LABEL_BOX) - LABEL_AND_ANSWER.x;
    const labelArea = sliceRaster(
      handwritingOnly,
      { top: 0, bottom: handwritingOnly.height },
      { left: 0, right: labelRight },
    );
    expect(isAllWhite(labelArea)).toBe(true);
    expect(countWrittenInk(handwritingOnly)).toBeGreaterThan(0);
  });

  it('leaves a slightly misaligned blank form white', () => {
    const blankForm = makeBlankForm();
    const printedInk = cropBox(findPrintedInk(blankForm), LABEL_AND_ANSWER);

    const erased = erasePrintedInk(
      cropBox(shiftSlightly(blankForm), LABEL_AND_ANSWER),
      printedInk,
    );

    expect(isAllWhite(erased)).toBe(true);
  });
});

describe('findPrintedLines', () => {
  const UNDERLINE: BoundingBox = {
    x: NAME_UNDERLINE_LEFT,
    y: NAME_UNDERLINE_Y - 2,
    width: NAME_UNDERLINE_RIGHT - NAME_UNDERLINE_LEFT,
    height: 4,
  };

  it('finds the underline', () => {
    const printedLines = findPrintedLines(makeBlankForm());

    expect(countNonZero(cropBox(printedLines, UNDERLINE))).toBeGreaterThan(0);
  });

  it('leaves the underline in a slightly misaligned scan once left out of the print to erase', () => {
    const blankForm = makeBlankForm();
    const printedInk = findPrintedInk(blankForm);
    const printedTextOnly = leaveOutPrintedLines(printedInk, findPrintedLines(blankForm));
    const scannedAnswer = cropBox(shiftSlightly(blankForm), NAME_SLOT);
    const eraseWith = (mask: Raster): Raster => erasePrintedInk(scannedAnswer, cropBox(mask, NAME_SLOT));

    expect(isAllWhite(eraseWith(printedInk))).toBe(true);
    expect(isAllWhite(eraseWith(printedTextOnly))).toBe(false);
  });
});

describe('eraseFormPrint', () => {
  const BOX_TOP_LEFT: Point = [120, 30];
  const BOX_BOTTOM_RIGHT: Point = [520, 130];
  const [BOX_LEFT, BOX_TOP] = BOX_TOP_LEFT;
  const [BOX_RIGHT, BOX_BOTTOM] = BOX_BOTTOM_RIGHT;
  const BORDER_THICKNESS_PX = 2;
  const PEN = { colour: HANDWRITING_INK, thickness: 3 };
  const DARK_LEVEL = 128;
  // Pixels this close to a border are the border's as much as the writing's.
  const ON_BORDER_PX = 3;
  const BEYOND_PRINT_MARGIN: [number, number] = [0, 7];

  const makeBoxedField = (): Raster =>
    drawOn(whitePage(170, 560), (canvas) => {
      drawText(canvas, 'No.', [10, 90], { scale: 1, thickness: 2 });
      drawRectangle(canvas, BOX_TOP_LEFT, BOX_BOTTOM_RIGHT, { thickness: BORDER_THICKNESS_PX });
    });

  const eraseWithBlank = (scan: Raster, blank = makeBoxedField()): Raster =>
    eraseFormPrint(scan, {
      printedMarksCrop: findPrintedMarks(blank),
      printedLineMarginCrop: findPrintedLineMargin(blank),
    });

  const isDark = (image: Raster, [x, y]: Point): boolean =>
    (image.data[(y * image.width + x) * image.channels] ?? WHITE_LEVEL) < DARK_LEVEL;

  const isOnBorder = ([x, y]: Point): boolean =>
    [BOX_TOP, BOX_BOTTOM].some((borderY) => Math.abs(y - borderY) <= ON_BORDER_PX) ||
    [BOX_LEFT, BOX_RIGHT].some((borderX) => Math.abs(x - borderX) <= ON_BORDER_PX);

  /** Every pixel of the writing, drawn alone on white paper, clear of the box's borders. */
  const writingPixelsOffBorder = (writing: Raster): Point[] => {
    const pixels: Point[] = [];
    for (let y = 0; y < writing.height; y += 1) {
      for (let x = 0; x < writing.width; x += 1) {
        if (isDark(writing, [x, y]) && !isOnBorder([x, y])) {
          pixels.push([x, y]);
        }
      }
    }
    return pixels;
  };

  const expectWritingKept = (drawWriting: Parameters<typeof drawOn>[1]): void => {
    const erased = eraseWithBlank(drawOn(makeBoxedField(), drawWriting));

    const writingPixels = writingPixelsOffBorder(drawOn(whitePage(170, 560), drawWriting));
    expect(writingPixels.length).toBeGreaterThan(0);
    expect(writingPixels.filter((pixel) => !isDark(erased, pixel))).toEqual([]);
  };

  it('erases the box border and its label from a blank box, even slightly misaligned', () => {
    expect(isAllWhite(eraseWithBlank(shiftSlightly(makeBoxedField())))).toBe(true);
  });

  it('erases a border the scan left further off than the print margin', () => {
    const boxOnly = drawOn(whitePage(170, 560), (canvas) =>
      drawRectangle(canvas, BOX_TOP_LEFT, BOX_BOTTOM_RIGHT, { thickness: BORDER_THICKNESS_PX }),
    );

    expect(isAllWhite(eraseWithBlank(shiftPage(boxOnly, BEYOND_PRINT_MARGIN), boxOnly))).toBe(true);
  });

  it('keeps the whole stroke of a character crossing the bottom border', () => {
    const strokeX = 300;
    expectWritingKept((canvas) => drawLine(canvas, [strokeX, 70], [strokeX, 155], PEN));

    const erased = eraseWithBlank(
      drawOn(makeBoxedField(), (canvas) => drawLine(canvas, [strokeX, 70], [strokeX, 155], PEN)),
    );
    expect(isDark(erased, [strokeX, BOX_BOTTOM])).toBe(true);
  });

  it('keeps a letter resting on the bottom border', () => {
    expectWritingKept((canvas) => {
      drawLine(canvas, [200, 70], [200, BOX_BOTTOM - 2], PEN);
      drawLine(canvas, [200, BOX_BOTTOM - 2], [212, BOX_BOTTOM - 2], PEN);
    });
  });

  it('keeps a letter touching the side border', () => {
    expectWritingKept((canvas) => {
      drawLine(canvas, [BOX_LEFT + 1, 80], [BOX_LEFT + 30, 80], PEN);
      drawLine(canvas, [BOX_LEFT + 30, 60], [BOX_LEFT + 30, 100], PEN);
    });
  });

  it('erases a short piece of line left beside a border, as a bent rule leaves', () => {
    const scan = drawOn(makeBoxedField(), (canvas) =>
      drawLine(canvas, [300, BOX_BOTTOM - 5], [315, BOX_BOTTOM - 5], { thickness: 2 }),
    );

    expect(isAllWhite(eraseWithBlank(scan))).toBe(true);
  });

  it("erases another field's writing reaching into the crop past a border", () => {
    const scan = drawOn(makeBoxedField(), (canvas) =>
      drawLine(canvas, [300, 0], [300, BOX_TOP - 3], PEN),
    );

    const erased = eraseWithBlank(scan);

    expect(isDark(erased, [300, BOX_TOP - 4])).toBe(false);
  });

  it('returns an empty crop unchanged', () => {
    const empty = createRaster(0, 0, 3);

    expect(
      eraseFormPrint(empty, {
        printedMarksCrop: empty,
        printedLineMarginCrop: empty,
      }),
    ).toBe(empty);
  });
});
