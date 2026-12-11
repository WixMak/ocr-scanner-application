import { roundHalfToEven } from '../shared/rounding.js';
import { cv } from '../shared/openCv.js';
import { WHITE_BGR, toGrayscale } from './page.js';
import { fromMat, toMat, withMatScope, type Raster } from '../shared/raster.js';

// The tilt is measured on a smaller copy of the page: wide enough that a 0.05 degree turn still
// moves the ends of a row by a pixel, which pages of short text lines need to be measured exactly.
const MEASURE_WIDTH_PX = 1200;
// Larger tilts are not treated as a skewed scan: the page is more likely sideways or misread.
const MAX_TILT_DEGREES = 15;
// Searching well past the limit finds a large tilt as itself, so it is left alone rather than
// mistaken for a smaller one where a regular grid of boxes happens to line up diagonally.
const COARSE_SEARCH_LIMIT_DEGREES = 45;
const COARSE_STEP_DEGREES = 1;
const FINE_STEP_DEGREES = 0.05;
// Turning a page by less than this would only soften it.
const MIN_TILT_DEGREES = 0.1;
// A page with less ink than this has too little print to measure.
const MIN_INK_RATIO = 0.001;
// The best angle must line the ink up into clearly sharper rows than leaving the page as it is.
const MIN_SHARPNESS_GAIN = 1.02;
const MAX_VALUE = 255;
const DEGREES_PER_HALF_TURN = 180;

type InkPoints = {
  xs: Float64Array;
  ys: Float64Array;
  radius: number;
};

export type DeskewResult = {
  image: Raster;
  /** How far the page was tilted anticlockwise before it was turned level; 0 when left as it is. */
  tiltDegrees: number;
};

type TiltCandidate = {
  tiltDegrees: number;
  sharpness: number;
};

/**
 * Turn a scanned page so its printed rows run level, whatever the form's layout.
 *
 * Returns the same page when it is already level, nearly blank, or tilted past the limit.
 */
export const deskewPage = (page: Raster): DeskewResult => {
  const tiltDegrees = measureTiltDegrees(page);
  if (Math.abs(tiltDegrees) < MIN_TILT_DEGREES) {
    return { image: page, tiltDegrees: 0 };
  }
  return { image: rotateAboutCentre(page, -tiltDegrees), tiltDegrees };
};

/**
 * How far the page's printed rows are turned anticlockwise, in degrees, or 0 when it can't tell.
 *
 * The rows of a form (text lines, underlines, box edges) pile up into the fewest, fullest
 * horizontal bands when the page is level, so the tilt is the angle that sharpens them most.
 */
export const measureTiltDegrees = (page: Raster): number => {
  const ink = findInkPoints(page);
  if (ink === null) {
    return 0;
  }
  const coarseBest = findSharpestTilt(ink, {
    centre: 0,
    limit: COARSE_SEARCH_LIMIT_DEGREES,
    step: COARSE_STEP_DEGREES,
  });
  const fineBest = findSharpestTilt(ink, {
    centre: coarseBest.tiltDegrees,
    limit: COARSE_STEP_DEGREES,
    step: FINE_STEP_DEGREES,
  });
  const levelSharpness = measureRowSharpness(ink, 0);
  const isClearlySharper = fineBest.sharpness >= levelSharpness * MIN_SHARPNESS_GAIN;
  const isWithinLimit = Math.abs(fineBest.tiltDegrees) <= MAX_TILT_DEGREES;
  return isClearlySharper && isWithinLimit ? fineBest.tiltDegrees : 0;
};

/** Ink pixel positions of a shrunk copy of the page, measured from its centre. */
const findInkPoints = (page: Raster): InkPoints | null => {
  const ink = withMatScope((track) => {
    const scale = Math.min(MEASURE_WIDTH_PX / page.width, 1);
    const size = new cv.Size(
      Math.max(roundHalfToEven(page.width * scale), 1),
      Math.max(roundHalfToEven(page.height * scale), 1),
    );
    const shrunk = track(new cv.Mat());
    cv.resize(toMat(toGrayscale(page), track), shrunk, size, 0, 0, cv.INTER_AREA);
    const mask = track(new cv.Mat());
    cv.threshold(shrunk, mask, 0, MAX_VALUE, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
    return fromMat(mask);
  });
  const inkCount = ink.data.reduce((count, value) => (value > 0 ? count + 1 : count), 0);
  if (inkCount < ink.width * ink.height * MIN_INK_RATIO) {
    return null;
  }
  const xs = new Float64Array(inkCount);
  const ys = new Float64Array(inkCount);
  const centreX = ink.width / 2;
  const centreY = ink.height / 2;
  let pointIndex = 0;
  ink.data.forEach((value, pixelIndex) => {
    if (value === 0) {
      return;
    }
    xs[pointIndex] = (pixelIndex % ink.width) - centreX;
    ys[pointIndex] = Math.floor(pixelIndex / ink.width) - centreY;
    pointIndex += 1;
  });
  return { xs, ys, radius: Math.ceil(Math.hypot(centreX, centreY)) };
};

const findSharpestTilt = (
  ink: InkPoints,
  { centre, limit, step }: { centre: number; limit: number; step: number },
): TiltCandidate => {
  const stepCount = Math.round(limit / step);
  let best: TiltCandidate = { tiltDegrees: centre, sharpness: measureRowSharpness(ink, centre) };
  for (let stepIndex = -stepCount; stepIndex <= stepCount; stepIndex += 1) {
    const tiltDegrees = centre + stepIndex * step;
    const sharpness = measureRowSharpness(ink, tiltDegrees);
    if (sharpness > best.sharpness) {
      best = { tiltDegrees, sharpness };
    }
  }
  return best;
};

/**
 * Sum of squared ink counts per row once the tilt is undone: for the same amount of ink,
 * it grows as the ink gathers into fewer rows.
 */
const measureRowSharpness = (ink: InkPoints, tiltDegrees: number): number => {
  const radians = (tiltDegrees * Math.PI) / DEGREES_PER_HALF_TURN;
  const sine = Math.sin(radians);
  const cosine = Math.cos(radians);
  const rowCounts = new Float64Array(2 * ink.radius + 1);
  ink.xs.forEach((x, pointIndex) => {
    const y = ink.ys[pointIndex] ?? 0;
    const levelRow = Math.round(y * cosine + x * sine) + ink.radius;
    rowCounts[levelRow] = (rowCounts[levelRow] ?? 0) + 1;
  });
  return rowCounts.reduce((total, count) => total + count * count, 0);
};

const rotateAboutCentre = (page: Raster, angleDegrees: number): Raster =>
  withMatScope((track) => {
    const centre = new cv.Point(page.width / 2, page.height / 2);
    const transform = track(cv.getRotationMatrix2D(centre, angleDegrees, 1));
    const output = track(new cv.Mat());
    cv.warpAffine(
      toMat(page, track),
      output,
      transform,
      new cv.Size(page.width, page.height),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(...WHITE_BGR),
    );
    return fromMat(output);
  });
