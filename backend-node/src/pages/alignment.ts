import type { Mat } from '@techstark/opencv-js';
import { cv } from '../shared/openCv.js';
import { WHITE_BGR, toGrayscale } from './page.js';
import { fromMat, toMat, withMatScope, type Raster, type TrackMat } from '../shared/raster.js';

const MAX_ORB_FEATURES = 5000;
const LOWE_RATIO = 0.75;
export const MIN_INLIER_MATCHES = 30;
const RANSAC_REPROJECTION_THRESHOLD_PX = 5.0;
const NEAREST_NEIGHBOUR_COUNT = 2;
const ORB_DESCRIPTOR_BYTES = 32;
const HOMOGRAPHY_SIZE = 3;

export type AlignmentResult = {
  image: Raster;
  isAligned: boolean;
};

type Point = { x: number; y: number };

/** Keypoint positions and their ORB descriptors (one 32-byte row per keypoint), as plain data. */
export type PageFeatures = {
  points: Point[];
  descriptors: Uint8Array;
};

type FeatureMatch = {
  homography: Float64Array;
  inlierCount: number;
};

type OpenCvKeyPoint = { pt: Point };
type OpenCvMatch = { queryIdx: number; trainIdx: number; distance: number };
type OpenCvMatchPair = {
  size: () => number;
  get: (index: number) => OpenCvMatch;
  delete: () => void;
};

/**
 * Warp a filled-in scan onto the blank template so template field boxes line up.
 *
 * Falls back to a plain resize when not enough printed features match.
 */
export const alignToReference = (scan: Raster, reference: Raster): AlignmentResult => {
  const homography = estimateHomography(scan, reference);
  return withMatScope((track) => {
    const size = new cv.Size(reference.width, reference.height);
    const output = track(new cv.Mat());
    if (homography === null) {
      cv.resize(toMat(scan, track), output, size);
      return { image: fromMat(output), isAligned: false };
    }
    const transform = track(
      cv.matFromArray(HOMOGRAPHY_SIZE, HOMOGRAPHY_SIZE, cv.CV_64F, homography),
    );
    const white = new cv.Scalar(...WHITE_BGR);
    cv.warpPerspective(
      toMat(scan, track),
      output,
      transform,
      size,
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      white,
    );
    return { image: fromMat(output), isAligned: true };
  });
};

export const findPageFeatures = (page: Raster): PageFeatures =>
  withMatScope((track) => {
    const orb = track(new cv.ORB(MAX_ORB_FEATURES));
    const keypoints = track(new cv.KeyPointVector());
    const descriptors = track(new cv.Mat());
    const noMask = track(new cv.Mat());
    orb.detectAndCompute(toMat(toGrayscale(page), track), noMask, keypoints, descriptors);
    const points = Array.from({ length: keypoints.size() }, (_unused, index) => {
      const keypoint: OpenCvKeyPoint = keypoints.get(index);
      return { x: keypoint.pt.x, y: keypoint.pt.y };
    });
    const hasDescriptors = descriptors.rows > 0;
    return { points, descriptors: hasDescriptors ? descriptors.data.slice() : new Uint8Array() };
  });

/** How many printed features of the scan land in the same place on the reference page. */
export const countSharedFeatures = (scan: PageFeatures, reference: PageFeatures): number =>
  matchFeatures(scan, reference)?.inlierCount ?? 0;

const estimateHomography = (scan: Raster, reference: Raster): Float64Array | null => {
  const match = matchFeatures(findPageFeatures(scan), findPageFeatures(reference));
  if (match === null || match.inlierCount < MIN_INLIER_MATCHES) {
    return null;
  }
  return match.homography;
};

const toDescriptorMat = (features: PageFeatures, track: TrackMat): Mat => {
  const rowCount = features.descriptors.length / ORB_DESCRIPTOR_BYTES;
  return track(cv.matFromArray(rowCount, ORB_DESCRIPTOR_BYTES, cv.CV_8UC1, features.descriptors));
};

const toPointMat = (points: Point[], track: TrackMat): Mat => {
  const coordinates = points.flatMap((point) => [point.x, point.y]);
  return track(cv.matFromArray(points.length, 1, cv.CV_32FC2, coordinates));
};

const findGoodMatches = (scan: PageFeatures, reference: PageFeatures): OpenCvMatch[] =>
  withMatScope((track) => {
    const matcher = track(new cv.BFMatcher(cv.NORM_HAMMING));
    const candidatePairs = track(new cv.DMatchVectorVector());
    matcher.knnMatch(
      toDescriptorMat(scan, track),
      toDescriptorMat(reference, track),
      candidatePairs,
      NEAREST_NEIGHBOUR_COUNT,
    );
    const goodMatches: OpenCvMatch[] = [];
    for (let index = 0; index < candidatePairs.size(); index += 1) {
      const pair: OpenCvMatchPair = track(candidatePairs.get(index));
      if (pair.size() !== NEAREST_NEIGHBOUR_COUNT) {
        continue;
      }
      const [nearest, secondNearest] = [pair.get(0), pair.get(1)];
      if (nearest.distance < LOWE_RATIO * secondNearest.distance) {
        goodMatches.push({ ...nearest });
      }
    }
    return goodMatches;
  });

const pointAt = (features: PageFeatures, index: number): Point => {
  const point = features.points[index];
  if (point === undefined) {
    throw new RangeError(`No keypoint ${index}`);
  }
  return point;
};

const matchFeatures = (scan: PageFeatures, reference: PageFeatures): FeatureMatch | null => {
  if (scan.points.length === 0 || reference.points.length === 0) {
    return null;
  }
  const goodMatches = findGoodMatches(scan, reference);
  if (goodMatches.length < MIN_INLIER_MATCHES) {
    return null;
  }
  const scanPoints = goodMatches.map((match) => pointAt(scan, match.queryIdx));
  const referencePoints = goodMatches.map((match) => pointAt(reference, match.trainIdx));
  return withMatScope((track) => {
    const inlierMask = track(new cv.Mat());
    const homography = track(
      cv.findHomography(
        toPointMat(scanPoints, track),
        toPointMat(referencePoints, track),
        cv.RANSAC,
        RANSAC_REPROJECTION_THRESHOLD_PX,
        inlierMask,
      ),
    );
    if (homography.empty()) {
      return null;
    }
    return { homography: homography.data64F.slice(), inlierCount: cv.countNonZero(inlierMask) };
  });
};
