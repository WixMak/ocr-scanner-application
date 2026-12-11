import { WHITE_LEVEL } from '../test/forms.js';
import { createRaster, type ChannelCount, type Raster } from '../shared/raster.js';
import { WRITING_MARGIN_PX, cropToWriting } from './writingBox.js';

const BLACK = 0;
const NEAR_WHITE = 230;
const FAINT_INK = 200;
const CROP_WIDTH = 300;
const CROP_HEIGHT = 200;
const WRITING = { top: 150, bottom: 170, left: 40, right: 100 };

type Area = { top: number; bottom: number; left: number; right: number };

const paint = (raster: Raster, { top, bottom, left, right }: Area, value: number): void => {
  for (let row = top; row < bottom; row += 1) {
    const rowStart = (row * raster.width + left) * raster.channels;
    raster.data.fill(value, rowStart, rowStart + (right - left) * raster.channels);
  }
};

const cropWithWriting = (channels: ChannelCount = 1): Raster => {
  const crop = createRaster(CROP_WIDTH, CROP_HEIGHT, channels, WHITE_LEVEL);
  paint(crop, WRITING, BLACK);
  return crop;
};

const sizeOf = ({ width, height }: Raster) => ({ width, height });

const writingWithMargin = (writing: Area = WRITING) => ({
  width: writing.right - writing.left + 2 * WRITING_MARGIN_PX,
  height: writing.bottom - writing.top + 2 * WRITING_MARGIN_PX,
});

describe('cropToWriting', () => {
  it('cuts a crop to its writing with a margin', () => {
    expect(sizeOf(cropToWriting(cropWithWriting()))).toEqual(writingWithMargin());
  });

  it('cuts a colour crop the same way', () => {
    expect(sizeOf(cropToWriting(cropWithWriting(3)))).toEqual(writingWithMargin());
  });

  it('keeps a full stop next to the writing but cuts off a speck far away', () => {
    const crop = cropWithWriting();
    paint(crop, { top: 167, bottom: 169, left: 104, right: 106 }, BLACK);
    paint(crop, { top: 20, bottom: 22, left: 250, right: 252 }, BLACK);

    expect(sizeOf(cropToWriting(crop))).toEqual(writingWithMargin({ ...WRITING, right: 106 }));
  });

  it('does not count the near-white left by erased print as writing, but keeps faint writing', () => {
    const crop = cropWithWriting();
    paint(crop, { top: 10, bottom: 12, left: 0, right: CROP_WIDTH }, NEAR_WHITE);
    paint(crop, { ...WRITING, left: 110, right: 116 }, FAINT_INK);

    expect(sizeOf(cropToWriting(crop))).toEqual(writingWithMargin({ ...WRITING, right: 116 }));
  });

  it('leaves a crop with no writing as it is', () => {
    const crop = createRaster(80, 50, 1, WHITE_LEVEL);

    expect(cropToWriting(crop)).toBe(crop);
  });

  it('cuts a crop where another image shows the writing', () => {
    const crop = createRaster(CROP_WIDTH, CROP_HEIGHT, 1, BLACK);

    expect(sizeOf(cropToWriting(crop, cropWithWriting()))).toEqual(writingWithMargin());
  });
});
