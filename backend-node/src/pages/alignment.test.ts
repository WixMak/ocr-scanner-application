import { cv } from '../shared/openCv.js';
import {
  MIN_INLIER_MATCHES,
  alignToReference,
  countSharedFeatures,
  findPageFeatures,
} from './alignment.js';
import { createRaster, fromMat, toMat, withMatScope, type Raster } from '../shared/raster.js';
import { drawOn, drawText, makeBlankForm, rotatePage, whitePage } from '../test/forms.js';

const MAX_MEAN_PIXEL_DIFFERENCE = 12;

const rotateAndShift = (image: Raster): Raster =>
  rotatePage(image, { angleDegrees: 2.5, scale: 0.93, shift: [25, -18] });

const meanAbsoluteDifference = (first: Raster, second: Raster): number =>
  withMatScope((track) => {
    const difference = track(new cv.Mat());
    cv.absdiff(toMat(first, track), toMat(second, track), difference);
    const { data } = fromMat(difference);
    let total = 0;
    for (const value of data) {
      total += value;
    }
    return total / data.length;
  });

describe('alignToReference', () => {
  it('aligns a rotated scan back onto the blank form', () => {
    const blankForm = makeBlankForm();

    const result = alignToReference(rotateAndShift(blankForm), blankForm);

    expect(result.isAligned).toBe(true);
    expect(meanAbsoluteDifference(result.image, blankForm)).toBeLessThan(
      MAX_MEAN_PIXEL_DIFFERENCE,
    );
  });

  it('falls back to a resize when the scan has no matching features', () => {
    const blankForm = makeBlankForm();
    const featurelessScan = createRaster(400, 500, 3, 255);

    const result = alignToReference(featurelessScan, blankForm);

    expect(result.isAligned).toBe(false);
    expect([result.image.width, result.image.height]).toEqual([blankForm.width, blankForm.height]);
  });
});

describe('countSharedFeatures', () => {
  it('counts the printed features a scan shares with the same page', () => {
    const blankForm = makeBlankForm();

    const shared = countSharedFeatures(
      findPageFeatures(rotateAndShift(blankForm)),
      findPageFeatures(blankForm),
    );

    expect(shared).toBeGreaterThanOrEqual(MIN_INLIER_MATCHES);
  });

  it('finds no shared features between unrelated pages', () => {
    const sparsePage = drawOn(whitePage(), (canvas) => {
      drawText(canvas, 'OK', [700, 600], { scale: 2, thickness: 4 });
    });

    const shared = countSharedFeatures(
      findPageFeatures(sparsePage),
      findPageFeatures(makeBlankForm()),
    );

    expect(shared).toBe(0);
  });

  it('finds no shared features on a blank page', () => {
    const blankPage = whitePage();

    expect(countSharedFeatures(findPageFeatures(blankPage), findPageFeatures(blankPage))).toBe(0);
  });
});
