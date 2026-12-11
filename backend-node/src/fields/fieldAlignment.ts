import type { Mat } from '@techstark/opencv-js';
import { bottomEdge, createBoundingBox, rightEdge } from '../shared/boundingBox.js';
import type { BoundingBox } from '../shared/schemas.js';
import { findInk } from './ink.js';
import { cv } from '../shared/openCv.js';
import { cropBox, toGrayscale } from '../pages/page.js';
import { fromMat, toMat, withMatScope, type Raster, type TrackMat } from '../shared/raster.js';

// Printed lines around the field give the fit something to lock on to.
const FIELD_CONTEXT_PX = 40;
// A bent page leaves fields up to ~15 px off after the page-level alignment.
const MAX_FIELD_SHIFT_PX = 20;
// 100 steps took ~15% longer for the same read values on the reading set; fewer steps or a looser
// epsilon left comb ticks and rules on the bent DDA phone photos.
const ECC_MAX_ITERATIONS = 50;
const ECC_CONVERGENCE_EPSILON = 1e-5;
const ECC_GAUSSIAN_FILTER_SIZE = 5;
const AFFINE_ROWS = 2;
const AFFINE_COLUMNS = 3;

type Offset = { x: number; y: number };

/** The filled page around one field, refitted so its print lies on the blank form's print. */
export type FieldArea = {
  origin: Offset;
  image: Raster;
};

/**
 * Fit the filled page to the blank form again around one area, with a small shift and tilt, to
 * undo bends and curl that one page-wide transform can't. Keeps the page-level alignment when no
 * fit matches the blank form better.
 */
export const alignFieldArea = (
  filledPage: Raster,
  blankPage: Raster,
  area: BoundingBox,
): FieldArea => {
  const contextBox = expandWithinPage(area, FIELD_CONTEXT_PX, blankPage);
  const searchBox = expandWithinPage(contextBox, MAX_FIELD_SHIFT_PX, filledPage);
  const blankContext = cropBox(blankPage, contextBox);
  const filledSearch = cropBox(filledPage, searchBox);
  const unshifted = { x: contextBox.x - searchBox.x, y: contextBox.y - searchBox.y };
  const image = withMatScope((track) => {
    const fitter = createFitter(blankContext, filledSearch, track);
    const pageLevelWarp = translation(unshifted, track);
    const coarseWarp = translation(findCoarseShift(blankContext, filledSearch), track);
    const fittedWarps = [pageLevelWarp, coarseWarp].flatMap((warp) => fitter.refine(warp));
    return fitter.warp(pickBestWarp(pageLevelWarp, [coarseWarp, ...fittedWarps], fitter.score));
  });
  return { origin: { x: contextBox.x, y: contextBox.y }, image };
};

/** Cut a box, given in page coordinates, out of a refitted area. */
export const cropFieldArea = (area: FieldArea, box: BoundingBox, margin = 0): Raster =>
  cropBox(area.image, { ...box, x: box.x - area.origin.x, y: box.y - area.origin.y }, margin);

/** The page-level alignment wins ties, so a fit has to match the blank form strictly better. */
const pickBestWarp = (
  pageLevelWarp: Mat,
  candidates: readonly Mat[],
  score: (warp: Mat) => number,
): Mat => {
  let bestWarp = pageLevelWarp;
  let bestScore = score(pageLevelWarp);
  for (const candidate of candidates) {
    const candidateScore = score(candidate);
    if (candidateScore > bestScore) {
      bestWarp = candidate;
      bestScore = candidateScore;
    }
  }
  return bestWarp;
};

type Fitter = {
  refine: (startingWarp: Mat) => Mat[];
  score: (warp: Mat) => number;
  warp: (warp: Mat) => Raster;
};

const createFitter = (blankContext: Raster, filledSearch: Raster, track: TrackMat): Fitter => {
  const blankGray = toMat(toGrayscale(blankContext), track);
  const filledGray = toMat(toGrayscale(filledSearch), track);
  const blankFloat = toFloat(blankGray, track);
  const filledFloat = toFloat(filledGray, track);
  const size = new cv.Size(blankContext.width, blankContext.height);
  const warpInto = (source: Mat, warp: Mat): Mat => {
    const warped = track(new cv.Mat());
    const flags = cv.INTER_LINEAR + cv.WARP_INVERSE_MAP;
    cv.warpAffine(source, warped, warp, size, flags, cv.BORDER_REPLICATE);
    return warped;
  };
  return {
    refine: (startingWarp) => {
      const warp = track(startingWarp.clone());
      const criteria = new cv.TermCriteria(
        cv.TermCriteria_COUNT + cv.TermCriteria_EPS,
        ECC_MAX_ITERATIONS,
        ECC_CONVERGENCE_EPSILON,
      );
      const noMask = track(new cv.Mat());
      try {
        cv.findTransformECC(
          blankFloat,
          filledFloat,
          warp,
          cv.MOTION_AFFINE,
          criteria,
          noMask,
          ECC_GAUSSIAN_FILTER_SIZE,
        );
        return [warp];
      } catch {
        // ECC throws when it can't converge, e.g. on a plain area; the starting warp still competes.
        return [];
      }
    },
    score: (warp) => correlation(blankGray, warpInto(filledGray, warp), track),
    warp: (warp) => fromMat(warpInto(toMat(filledSearch, track), warp)),
  };
};

const toFloat = (gray: Mat, track: TrackMat): Mat => {
  const floating = track(new cv.Mat());
  gray.convertTo(floating, cv.CV_32F);
  return floating;
};

/** Normalised correlation of two same-sized images, from -1 to 1. */
const correlation = (first: Mat, second: Mat, track: TrackMat): number => {
  const result = track(new cv.Mat());
  cv.matchTemplate(first, second, result, cv.TM_CCOEFF_NORMED);
  return result.floatAt(0, 0);
};

const translation = (offset: Offset, track: TrackMat): Mat =>
  track(
    cv.matFromArray(AFFINE_ROWS, AFFINE_COLUMNS, cv.CV_32F, [1, 0, offset.x, 0, 1, offset.y]),
  );

/** ECC only finds small corrections, so start it from the best whole-pixel shift of the print. */
const findCoarseShift = (blankContext: Raster, filledSearch: Raster): Offset =>
  withMatScope((track) => {
    const result = track(new cv.Mat());
    cv.matchTemplate(
      findInk(filledSearch, track),
      findInk(blankContext, track),
      result,
      cv.TM_CCORR_NORMED,
    );
    // The typings follow the C++ signature; the JavaScript binding takes (src, mask).
    const noMask = track(new cv.Mat());
    const { maxLoc } = cv.minMaxLoc(result, noMask);
    return { x: maxLoc.x, y: maxLoc.y };
  });

const expandWithinPage = (box: BoundingBox, padding: number, page: Raster): BoundingBox => {
  const left = Math.max(box.x - padding, 0);
  const top = Math.max(box.y - padding, 0);
  const right = Math.min(rightEdge(box) + padding, page.width);
  const bottom = Math.min(bottomEdge(box) + padding, page.height);
  return createBoundingBox({ x: left, y: top, width: right - left, height: bottom - top });
};
