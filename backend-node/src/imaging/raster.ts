import type { Mat } from '@techstark/opencv-js';
import { cv } from './openCv.js';

export type ChannelCount = 1 | 3;

/** Pixels in row-major order; colour images are BGR, as OpenCV stores them. */
export type Raster = {
  readonly width: number;
  readonly height: number;
  readonly channels: ChannelCount;
  readonly data: Uint8Array;
};

export type RowRange = { top: number; bottom: number };
export type ColumnRange = { left: number; right: number };

type Deletable = { delete: () => void };
export type TrackMat = <Tracked extends Deletable>(tracked: Tracked) => Tracked;

/** Runs OpenCV work and frees every Mat it tracked, even when the work throws. */
export const withMatScope = <Result>(work: (track: TrackMat) => Result): Result => {
  const tracked: Deletable[] = [];
  const track: TrackMat = (item) => {
    tracked.push(item);
    return item;
  };
  try {
    return work(track);
  } finally {
    tracked.forEach((item) => item.delete());
  }
};

export const createRaster = (
  width: number,
  height: number,
  channels: ChannelCount,
  fillValue = 0,
): Raster => ({
  width,
  height,
  channels,
  data: new Uint8Array(width * height * channels).fill(fillValue),
});

export const isEmptyRaster = (raster: Raster): boolean => raster.width === 0 || raster.height === 0;

export const toMat = (raster: Raster, track: TrackMat): Mat => {
  const type = raster.channels === 1 ? cv.CV_8UC1 : cv.CV_8UC3;
  if (isEmptyRaster(raster)) {
    return track(new cv.Mat(raster.height, raster.width, type));
  }
  return track(cv.matFromArray(raster.height, raster.width, type, raster.data));
};

const toChannelCount = (channels: number): ChannelCount => {
  if (channels === 1 || channels === 3) {
    return channels;
  }
  throw new RangeError(`Unsupported channel count: ${channels}`);
};

export const fromMat = (mat: Mat): Raster => ({
  width: mat.cols,
  height: mat.rows,
  channels: toChannelCount(mat.channels()),
  data: mat.data.slice(),
});

/** Clamp a slice to the axis, counting negative ends back from the far end, like an array slice. */
const toSliceBounds = (start: number, end: number, length: number): [number, number] => {
  const clamp = (position: number): number => {
    const fromStart = position < 0 ? position + length : position;
    return Math.min(Math.max(fromStart, 0), length);
  };
  const clampedStart = clamp(start);
  return [clampedStart, Math.max(clamp(end), clampedStart)];
};

/** Copy out a rectangle of the raster; ranges past the edges are clipped. */
export const sliceRaster = (raster: Raster, rows: RowRange, columns?: ColumnRange): Raster => {
  const [top, bottom] = toSliceBounds(rows.top, rows.bottom, raster.height);
  const [left, right] = toSliceBounds(
    columns?.left ?? 0,
    columns?.right ?? raster.width,
    raster.width,
  );
  const width = right - left;
  const height = bottom - top;
  const rowLength = width * raster.channels;
  const data = new Uint8Array(height * rowLength);
  for (let row = 0; row < height; row += 1) {
    const sourceStart = ((top + row) * raster.width + left) * raster.channels;
    data.set(raster.data.subarray(sourceStart, sourceStart + rowLength), row * rowLength);
  }
  return { width, height, channels: raster.channels, data };
};

export const countNonZero = (raster: Raster): number => {
  let count = 0;
  for (const value of raster.data) {
    if (value !== 0) {
      count += 1;
    }
  }
  return count;
};

/** Mean of every value, or NaN for an empty raster, so "darker than" checks on it are false. */
export const meanValue = (raster: Raster): number => {
  let total = 0;
  for (const value of raster.data) {
    total += value;
  }
  return total / raster.data.length;
};

export const countNonZeroPerRow = (raster: Raster): number[] => {
  const rowLength = raster.width * raster.channels;
  const counts: number[] = [];
  for (let row = 0; row < raster.height; row += 1) {
    const rowData = raster.data.subarray(row * rowLength, (row + 1) * rowLength);
    counts.push(countNonZero({ ...raster, height: 1, data: rowData }));
  }
  return counts;
};

export const pixelValue = (raster: Raster, row: number, column: number, channel = 0): number =>
  raster.data[(row * raster.width + column) * raster.channels + channel] ?? 0;
