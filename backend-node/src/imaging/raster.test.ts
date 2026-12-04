import { cv } from './openCv.js';
import {
  countNonZero,
  countNonZeroPerRow,
  createRaster,
  fromMat,
  meanValue,
  pixelValue,
  sliceRaster,
  toMat,
  withMatScope,
  type Raster,
} from './raster.js';

const numbered: Raster = {
  width: 3,
  height: 2,
  channels: 1,
  data: Uint8Array.from([0, 1, 2, 3, 0, 5]),
};

describe('sliceRaster', () => {
  it('copies out the rows and columns asked for', () => {
    const slice = sliceRaster(numbered, { top: 0, bottom: 2 }, { left: 1, right: 3 });

    expect(slice).toEqual({
      width: 2,
      height: 2,
      channels: 1,
      data: Uint8Array.from([1, 2, 0, 5]),
    });
  });

  it('clips ranges past the edges and counts negative ends from the far side', () => {
    expect(sliceRaster(numbered, { top: -1, bottom: 10 }, { left: -2, right: 99 }).data).toEqual(
      Uint8Array.from([0, 5]),
    );
  });

  it('gives an empty raster when the range is reversed', () => {
    expect(sliceRaster(numbered, { top: 2, bottom: 1 })).toMatchObject({ width: 3, height: 0 });
  });
});

describe('pixel statistics', () => {
  it('counts non-zero values overall and per row', () => {
    expect(countNonZero(numbered)).toBe(4);
    expect(countNonZeroPerRow(numbered)).toEqual([2, 2]);
  });

  it('gives the mean, or NaN for an empty raster', () => {
    expect(meanValue(numbered)).toBeCloseTo(11 / 6);
    expect(meanValue(createRaster(0, 0, 1))).toBeNaN();
  });

  it('reads a single pixel value', () => {
    expect(pixelValue(numbered, 1, 2)).toBe(5);
    expect(pixelValue(numbered, 5, 5)).toBe(0);
  });
});

describe('OpenCV conversion', () => {
  it('round-trips a raster through a Mat', () => {
    const restored = withMatScope((track) => fromMat(toMat(numbered, track)));

    expect(restored).toEqual(numbered);
  });

  it('converts an empty raster', () => {
    const restored = withMatScope((track) => fromMat(toMat(createRaster(0, 0, 3), track)));

    expect(restored).toMatchObject({ width: 0, height: 0, channels: 3 });
  });

  it('refuses a Mat with an unsupported channel count', () => {
    expect(() =>
      withMatScope((track) => fromMat(track(new cv.Mat(1, 1, cv.CV_8UC4)))),
    ).toThrow('Unsupported channel count: 4');
  });

  it('frees tracked Mats even when the work fails', () => {
    const mat = new cv.Mat(1, 1, cv.CV_8UC1);

    expect(() =>
      withMatScope((track) => {
        track(mat);
        throw new Error('work failed');
      }),
    ).toThrow('work failed');
    expect(mat.isDeleted()).toBe(true);
  });
});
