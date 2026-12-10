import { groupIntoLines, type TextRegion } from './textLines.js';

// The same cases as paddle_training's tests of detection.group_into_lines, so both find the same lines.
const region = (top: number, bottom: number, left: number, right: number): TextRegion => ({
  top,
  bottom,
  left,
  right,
});

describe('groupIntoLines', () => {
  it('makes one line of the words on a line and gives the lines top to bottom', () => {
    const secondLineWord = region(70, 100, 10, 200);
    const firstLineWords = [region(10, 40, 300, 400), region(12, 42, 10, 250)];

    expect(groupIntoLines([secondLineWord, ...firstLineWords])).toEqual([
      { top: 10, bottom: 42 },
      { top: 70, bottom: 100 },
    ]);
  });

  it('lets lines whose tails overlap meet halfway', () => {
    expect(groupIntoLines([region(10, 50, 0, 300), region(40, 90, 0, 300)])).toEqual([
      { top: 10, bottom: 45 },
      { top: 45, bottom: 90 },
    ]);
  });

  it('makes no line of a stray mark, but one of a single large character', () => {
    const line = region(60, 120, 0, 400);

    expect(groupIntoLines([line, region(5, 30, 380, 395)])).toEqual([{ top: 60, bottom: 120 }]);
    expect(groupIntoLines([line, region(0, 50, 0, 40)])).toEqual([
      { top: 0, bottom: 50 },
      { top: 60, bottom: 120 },
    ]);
  });

  it('makes one line of words that start on the same row, whatever their order', () => {
    const words = [
      region(10, 40, 50, 100),
      region(10, 40, 0, 200),
      region(10, 40, 0, 100),
      region(10, 35, 300, 400),
    ];

    expect(groupIntoLines(words)).toEqual([{ top: 10, bottom: 40 }]);
    expect(groupIntoLines([...words].reverse())).toEqual([{ top: 10, bottom: 40 }]);
  });

  it('finds no line where there is no text', () => {
    expect(groupIntoLines([])).toEqual([]);
  });
});
