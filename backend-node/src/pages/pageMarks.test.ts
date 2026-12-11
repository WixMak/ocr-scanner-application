import { cv } from '../shared/openCv.js';
import { readPageNumber } from './pageMarks.js';
import type { Raster } from '../shared/raster.js';
import {
  FIRST_NUMBER_MARK_X,
  PAGE_MARK_SIZE_PX,
  PAGE_MARK_TOP_FROM_BOTTOM_PX,
  addPageMarks,
  drawOn,
  drawRectangle,
  makeBlankForm,
  rotatePage,
} from '../test/forms.js';

const SKEW_DEGREES = 1.5;
const OFF_ROW_GAP_PX = 4;
const BAR_FROM_BOTTOM_PX = 40;
const BAR_HEIGHT_PX = 30;
const OUTLINE_THICKNESS = 3;

const skew = (page: Raster): Raster => rotatePage(page, { angleDegrees: SKEW_DEGREES, scale: 1 });

const drawSquare = (page: Raster, left: number, { isFilled }: { isFilled: boolean }): Raster =>
  drawOn(page, (canvas) => {
    const top = page.height - PAGE_MARK_TOP_FROM_BOTTOM_PX;
    drawRectangle(canvas, [left, top], [left + PAGE_MARK_SIZE_PX, top + PAGE_MARK_SIZE_PX], {
      thickness: isFilled ? cv.FILLED : OUTLINE_THICKNESS,
    });
  });

describe('readPageNumber', () => {
  it.each([1, 3, 9])('counts %i mark(s) between the corner squares', (pageNumber) => {
    expect(readPageNumber(addPageMarks(makeBlankForm(), pageNumber))).toBe(pageNumber);
  });

  it('reads marks on a slightly skewed scan', () => {
    expect(readPageNumber(skew(addPageMarks(makeBlankForm(), 4)))).toBe(4);
  });

  it('gives no number for a page without marks', () => {
    expect(readPageNumber(makeBlankForm())).toBeNull();
  });

  it('gives no number for the corner squares alone', () => {
    expect(readPageNumber(addPageMarks(makeBlankForm(), 0))).toBeNull();
  });

  it('ignores squares away from the corners', () => {
    let page = makeBlankForm();
    for (const left of [600, 700, 800]) {
      page = drawSquare(page, left, { isFilled: true });
    }

    expect(readPageNumber(page)).toBeNull();
  });

  it('does not count empty tick boxes in the row', () => {
    const page = drawSquare(addPageMarks(makeBlankForm(), 2), FIRST_NUMBER_MARK_X + 400, {
      isFilled: false,
    });

    expect(readPageNumber(page)).toBe(2);
  });

  it('does not count squares off the row', () => {
    const marked = addPageMarks(makeBlankForm(), 2);
    const offRowTop =
      marked.height - PAGE_MARK_TOP_FROM_BOTTOM_PX - PAGE_MARK_SIZE_PX - OFF_ROW_GAP_PX;
    const page = drawOn(marked, (canvas) => {
      const bottomRight = [900 + PAGE_MARK_SIZE_PX, offRowTop + PAGE_MARK_SIZE_PX] as const;
      drawRectangle(canvas, [900, offRowTop], bottomRight, { thickness: cv.FILLED });
    });

    expect(readPageNumber(page)).toBe(2);
  });

  it('does not take a black bar along the bottom for a page mark', () => {
    const marked = addPageMarks(makeBlankForm(), 3);
    const barTop = marked.height - BAR_FROM_BOTTOM_PX;
    const page = drawOn(marked, (canvas) => {
      drawRectangle(canvas, [0, barTop], [marked.width, barTop + BAR_HEIGHT_PX], {
        thickness: cv.FILLED,
      });
    });

    expect(readPageNumber(page)).toBe(3);
  });
});
