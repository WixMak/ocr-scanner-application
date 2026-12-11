import { WHITE_LEVEL } from '../test/forms.js';
import { createRaster, type ChannelCount, type Raster, type RowRange } from '../shared/raster.js';
import { findWritingLineBands, splitIntoWritingLines } from './writingLines.js';

const BLACK = 0;
const CROP_WIDTH = 600;
const CROP_HEIGHT = 130;
const LINE_THICKNESS_PX = 2;
// Like the DDA name box: borders at the top and bottom and one ruled line between its two lines.
const TOP_BORDER_ROW = 5;
const RULED_LINE_ROW = 61;
const LOWER_RULED_LINE_ROW = 116;
const BOTTOM_BORDER_ROW = 123;
const TWO_LINE_BANDS: RowRange[] = [
  { top: TOP_BORDER_ROW + LINE_THICKNESS_PX, bottom: RULED_LINE_ROW },
  { top: RULED_LINE_ROW + LINE_THICKNESS_PX, bottom: LOWER_RULED_LINE_ROW },
];
const FIRST_LINE_WRITING = { top: 30, bottom: 55, left: 40, right: 200 };
const SECOND_LINE_WRITING = { top: 85, bottom: 110, left: 60, right: 160 };

type Area = { top: number; bottom: number; left: number; right: number };

const paint = (raster: Raster, { top, bottom, left, right }: Area, value: number): void => {
  for (let row = top; row < bottom; row += 1) {
    const rowStart = (row * raster.width + left) * raster.channels;
    raster.data.fill(value, rowStart, rowStart + (right - left) * raster.channels);
  }
};

const paintLine = (raster: Raster, row: number, { left = 0, right = raster.width } = {}): void =>
  paint(raster, { top: row, bottom: row + LINE_THICKNESS_PX, left, right }, BLACK);

const blankCrop = (lineRows: readonly number[]): Raster => {
  const crop = createRaster(CROP_WIDTH, CROP_HEIGHT, 3, WHITE_LEVEL);
  lineRows.forEach((row) => paintLine(crop, row));
  return crop;
};

const writtenCrop = (writing: readonly Area[], channels: ChannelCount = 1): Raster => {
  const crop = createRaster(CROP_WIDTH, CROP_HEIGHT, channels, WHITE_LEVEL);
  writing.forEach((area) => paint(crop, area, BLACK));
  return crop;
};

const pixelAt = (raster: Raster, row: number, column: number): number | undefined =>
  raster.data[(row * raster.width + column) * raster.channels];

const isWrittenAt = (raster: Raster, { top, left }: Area): boolean =>
  pixelAt(raster, top, left) === BLACK;

describe('findWritingLineBands', () => {
  it('finds a band between each pair of lines across the field, leaving out thin strips', () => {
    const blank = blankCrop([
      TOP_BORDER_ROW,
      RULED_LINE_ROW,
      LOWER_RULED_LINE_ROW,
      BOTTOM_BORDER_ROW,
    ]);

    expect(findWritingLineBands(blank)).toEqual(TWO_LINE_BANDS);
  });

  it('finds one band in a field ruled for one line', () => {
    const blank = blankCrop([TOP_BORDER_ROW, BOTTOM_BORDER_ROW]);

    expect(findWritingLineBands(blank)).toEqual([
      { top: TOP_BORDER_ROW + LINE_THICKNESS_PX, bottom: BOTTOM_BORDER_ROW },
    ]);
  });

  it('finds one band in a field with no printed lines', () => {
    expect(findWritingLineBands(blankCrop([]))).toEqual([{ top: 0, bottom: CROP_HEIGHT }]);
  });

  it('does not split a field at a printed line running across less than half of it', () => {
    const blank = blankCrop([TOP_BORDER_ROW, BOTTOM_BORDER_ROW]);
    paintLine(blank, RULED_LINE_ROW, { left: 0, right: CROP_WIDTH / 4 });

    expect(findWritingLineBands(blank)).toHaveLength(1);
  });
});

describe('splitIntoWritingLines', () => {
  it('gives each written line on its own, top to bottom, the other line whitened', () => {
    const crop = writtenCrop([FIRST_LINE_WRITING, SECOND_LINE_WRITING]);

    const [firstLine, secondLine, ...rest] = splitIntoWritingLines(crop, TWO_LINE_BANDS);

    expect(rest).toEqual([]);
    expect(firstLine && isWrittenAt(firstLine, FIRST_LINE_WRITING)).toBe(true);
    expect(firstLine && isWrittenAt(firstLine, SECOND_LINE_WRITING)).toBe(false);
    expect(secondLine && isWrittenAt(secondLine, SECOND_LINE_WRITING)).toBe(true);
    expect(secondLine && isWrittenAt(secondLine, FIRST_LINE_WRITING)).toBe(false);
  });

  it('splits a colour crop the same way', () => {
    const crop = writtenCrop([FIRST_LINE_WRITING, SECOND_LINE_WRITING], 3);

    const lines = splitIntoWritingLines(crop, TWO_LINE_BANDS);

    expect(lines.map((line) => line.channels)).toEqual([3, 3]);
    expect(lines[0]?.data.subarray(0, 3)).toEqual(Uint8Array.from([255, 255, 255]));
  });

  it('gives only the line written in when the other is left empty', () => {
    const lines = splitIntoWritingLines(writtenCrop([FIRST_LINE_WRITING]), TWO_LINE_BANDS);

    expect(lines).toHaveLength(1);
    expect(lines[0] && isWrittenAt(lines[0], FIRST_LINE_WRITING)).toBe(true);
  });

  it('keeps a tail hanging past the ruled line with the line it belongs to', () => {
    const letterWithTail = {
      ...FIRST_LINE_WRITING,
      right: FIRST_LINE_WRITING.left + 20,
    };
    const tail = {
      top: 50,
      bottom: 75,
      left: letterWithTail.left,
      right: letterWithTail.left + 4,
    };

    const lines = splitIntoWritingLines(writtenCrop([letterWithTail, tail]), TWO_LINE_BANDS);

    expect(lines).toHaveLength(1);
    expect(lines[0] && pixelAt(lines[0], tail.bottom - 1, tail.left)).toBe(BLACK);
  });

  it('does not count a dust speck as a line of writing', () => {
    const speck = { top: 90, bottom: 93, left: 300, right: 303 };

    const lines = splitIntoWritingLines(writtenCrop([FIRST_LINE_WRITING, speck]), TWO_LINE_BANDS);

    expect(lines).toHaveLength(1);
    expect(lines[0] && isWrittenAt(lines[0], speck)).toBe(false);
  });

  it('gives a crop with fewer than two bands back whole', () => {
    const crop = writtenCrop([FIRST_LINE_WRITING, SECOND_LINE_WRITING]);

    expect(splitIntoWritingLines(crop, TWO_LINE_BANDS.slice(0, 1))).toEqual([crop]);
    expect(splitIntoWritingLines(crop, [])[0]).toBe(crop);
  });

  it('gives a crop with no writing back whole', () => {
    const crop = writtenCrop([]);

    expect(splitIntoWritingLines(crop, TWO_LINE_BANDS)[0]).toBe(crop);
  });
});
