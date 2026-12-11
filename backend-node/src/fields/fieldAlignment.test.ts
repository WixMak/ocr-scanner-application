import type { BoundingBox } from '../shared/schemas.js';
import {
  NAME_ANSWER_BOX,
  WHITE_LEVEL,
  makeBlankForm,
  shiftPage,
  whitePage,
  writeOnForm,
} from '../test/forms.js';
import { alignFieldArea, cropFieldArea } from './fieldAlignment.js';
import { erasePrintedInk, findPrintedInk, hasWritingLeft } from './ink.js';
import { cropBox } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';

const CROP_MARGIN_PX = 8;
// Beyond the 4 px the erase widens print by, so the page-level crop keeps fragments of the line.
const BENT_PAGE_SHIFT: [number, number] = [9, -7];
const CORNER_BOX: BoundingBox = { x: 0, y: 0, width: 200, height: 60 };

const eraseNameField = (filledCrop: Raster, blankForm: Raster): Raster =>
  erasePrintedInk(filledCrop, cropBox(findPrintedInk(blankForm), NAME_ANSWER_BOX, CROP_MARGIN_PX));

const isAllWhite = (image: Raster): boolean => image.data.every((value) => value === WHITE_LEVEL);

describe('alignFieldArea', () => {
  it('lines a field that is off by more than the erase margin back up with the blank form', () => {
    const blankForm = makeBlankForm();
    const offsetScan = shiftPage(blankForm, BENT_PAGE_SHIFT);

    const area = alignFieldArea(offsetScan, blankForm, NAME_ANSWER_BOX);

    const pageLevelCrop = cropBox(offsetScan, NAME_ANSWER_BOX, CROP_MARGIN_PX);
    const refittedCrop = cropFieldArea(area, NAME_ANSWER_BOX, CROP_MARGIN_PX);
    expect(isAllWhite(eraseNameField(pageLevelCrop, blankForm))).toBe(false);
    expect(isAllWhite(eraseNameField(refittedCrop, blankForm))).toBe(true);
  });

  it('keeps the handwriting when it lines the field up', () => {
    const blankForm = makeBlankForm();
    const offsetScan = shiftPage(writeOnForm(blankForm, 'Chan'), BENT_PAGE_SHIFT);

    const area = alignFieldArea(offsetScan, blankForm, NAME_ANSWER_BOX);

    const refittedCrop = cropFieldArea(area, NAME_ANSWER_BOX, CROP_MARGIN_PX);
    expect(hasWritingLeft(eraseNameField(refittedCrop, blankForm))).toBe(true);
  });

  it('keeps the page-level alignment where the field already lines up', () => {
    const blankForm = makeBlankForm();

    const area = alignFieldArea(blankForm, blankForm, NAME_ANSWER_BOX);

    expect(cropFieldArea(area, NAME_ANSWER_BOX)).toEqual(cropBox(blankForm, NAME_ANSWER_BOX));
  });

  it('keeps the page-level alignment on a plain area with nothing to fit to', () => {
    const page = whitePage();

    const area = alignFieldArea(page, page, NAME_ANSWER_BOX);

    expect(isAllWhite(cropFieldArea(area, NAME_ANSWER_BOX))).toBe(true);
  });

  it('stays within the page for a field in its corner', () => {
    const blankForm = makeBlankForm();

    const area = alignFieldArea(blankForm, blankForm, CORNER_BOX);

    expect(area.origin).toEqual({ x: 0, y: 0 });
    expect(cropFieldArea(area, CORNER_BOX)).toEqual(cropBox(blankForm, CORNER_BOX));
  });
});

