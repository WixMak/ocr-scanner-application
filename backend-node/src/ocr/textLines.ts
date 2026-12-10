import type { RowRange } from '../imaging/raster.js';

/** Where the detection model found text in a crop, in crop pixels; bottom and right are exclusive. */
export type TextRegion = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

// The same rules as paddle_training/detection.py, which measured them on make-data and real crops.
// Two regions are on one line when their rows overlap by at least this share of the shorter one:
// words on a line overlap almost fully, a line's tails reach into the next line only a little.
const SAME_LINE_OVERLAP_SHARE = 0.5;
// A stray mark above or below the writing (a bracket, a tick, print the erase missed) is found as a
// line of its own. A line narrower than it is tall and shorter than this share of the tallest line
// is such a mark: real lines are wide, and a line of one large character is tall.
const STRAY_MARK_HEIGHT_SHARE = 0.6;

const heightOf = ({ top, bottom }: RowRange): number => bottom - top;

const rowsOverlapShare = (first: RowRange, second: RowRange): number => {
  const overlap = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
  return overlap / Math.min(heightOf(first), heightOf(second));
};

const enclose = (first: TextRegion, second: TextRegion): TextRegion => ({
  top: Math.min(first.top, second.top),
  bottom: Math.max(first.bottom, second.bottom),
  left: Math.min(first.left, second.left),
  right: Math.max(first.right, second.right),
});

const compareRegions = (first: TextRegion, second: TextRegion): number =>
  first.top - second.top ||
  first.bottom - second.bottom ||
  first.left - second.left ||
  first.right - second.right;

const isStrayMark = (line: TextRegion, tallestHeight: number): boolean =>
  line.right - line.left < heightOf(line) &&
  heightOf(line) < tallestHeight * STRAY_MARK_HEIGHT_SHARE;

const withoutStrayMarks = (lines: readonly TextRegion[]): TextRegion[] => {
  const tallestHeight = Math.max(0, ...lines.map(heightOf));
  return lines.filter((line) => !isStrayMark(line, tallestHeight));
};

const mergeIntoLines = (regions: readonly TextRegion[]): TextRegion[] => {
  const lines: TextRegion[] = [];
  [...regions].sort(compareRegions).forEach((region) => {
    const sameLineIndex = lines.findIndex(
      (line) => rowsOverlapShare(line, region) >= SAME_LINE_OVERLAP_SHARE,
    );
    const sameLine = lines[sameLineIndex];
    if (sameLine === undefined) {
      lines.push(region);
      return;
    }
    lines[sameLineIndex] = enclose(sameLine, region);
  });
  return lines;
};

/** Lines meet halfway where they overlapped: a tail reaching into the next line goes with its own. */
const separateOverlappingLines = (lines: readonly RowRange[]): RowRange[] =>
  lines.reduce<RowRange[]>((separated, lower) => {
    const upper = separated.at(-1);
    if (upper === undefined || upper.bottom <= lower.top) {
      return [...separated, lower];
    }
    const meetingRow = Math.floor((upper.bottom + lower.top) / 2);
    return [
      ...separated.slice(0, -1),
      { ...upper, bottom: meetingRow },
      { ...lower, top: meetingRow },
    ];
  }, []);

/**
 * The rows of each line of text, top to bottom: regions whose rows overlap enough are one line,
 * and stray marks are no line of their own.
 */
export const groupIntoLines = (regions: readonly TextRegion[]): RowRange[] =>
  separateOverlappingLines(
    withoutStrayMarks(mergeIntoLines(regions))
      .map(({ top, bottom }) => ({ top, bottom }))
      .sort((first, second) => first.top - second.top),
  );
