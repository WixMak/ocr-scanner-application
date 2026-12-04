import type { Mat } from '@techstark/opencv-js';
import { cv } from './openCv.js';
import type { TrackMat } from './raster.js';

export type ComponentStats = {
  x: number;
  y: number;
  width: number;
  height: number;
  area: number;
};

export type LabelledComponents = {
  stats: ComponentStats[];
  labels: Int32Array;
};

const STATS_PER_COMPONENT = 5;

const toComponentStats = (stats: Mat): ComponentStats[] => {
  const values = stats.data32S;
  return Array.from({ length: stats.rows }, (_unused, component) => {
    const offset = component * STATS_PER_COMPONENT;
    return {
      x: values[offset + cv.CC_STAT_LEFT] ?? 0,
      y: values[offset + cv.CC_STAT_TOP] ?? 0,
      width: values[offset + cv.CC_STAT_WIDTH] ?? 0,
      height: values[offset + cv.CC_STAT_HEIGHT] ?? 0,
      area: values[offset + cv.CC_STAT_AREA] ?? 0,
    };
  });
};

/** Every 8-connected region of non-zero pixels; the first entry is the background. */
export const findLabelledComponents = (image: Mat, track: TrackMat): LabelledComponents => {
  const labels = track(new cv.Mat());
  const stats = track(new cv.Mat());
  const centroids = track(new cv.Mat());
  cv.connectedComponentsWithStats(image, labels, stats, centroids);
  return { stats: toComponentStats(stats), labels: labels.data32S.slice() };
};

export const readComponentStats = (image: Mat, track: TrackMat): ComponentStats[] =>
  findLabelledComponents(image, track).stats;
