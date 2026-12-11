import type { Mat } from '@techstark/opencv-js';
import { drawLine, drawOn, drawRectangle, drawText, whitePage } from '../test/forms.js';
import { hasCombCells } from './combCells.js';

const CROP_WIDTH = 400;
const CROP_HEIGHT = 60;
const CROP_MARGIN = 8;
const RIGHT_BORDER = CROP_WIDTH - CROP_MARGIN;
const BASE_LINE_Y = CROP_HEIGHT - CROP_MARGIN;
const CELL_WIDTH = 38;
const TICK_HEIGHT = 25;
const LINE_THICKNESS = 2;

const blankCrop = () => whitePage(CROP_HEIGHT, CROP_WIDTH);

const drawBoxBorder = (canvas: Mat): void => {
  drawRectangle(canvas, [CROP_MARGIN, CROP_MARGIN], [RIGHT_BORDER, BASE_LINE_Y], {
    thickness: LINE_THICKNESS,
  });
};

const cellWallsFrom = (firstWallX: number): number[] => {
  const walls: number[] = [];
  for (let wallX = firstWallX; wallX < RIGHT_BORDER - CELL_WIDTH / 2; wallX += CELL_WIDTH) {
    walls.push(wallX);
  }
  return walls;
};

describe('hasCombCells', () => {
  it('finds a box divided into a cell per character', () => {
    const comb = drawOn(blankCrop(), (canvas) => {
      drawBoxBorder(canvas);
      for (const wallX of cellWallsFrom(CROP_MARGIN + CELL_WIDTH)) {
        drawLine(canvas, [wallX, CROP_MARGIN], [wallX, BASE_LINE_Y], { thickness: LINE_THICKNESS });
      }
    });

    expect(hasCombCells(comb)).toBe(true);
  });

  it('finds ticks rising from a base line, with no box around them', () => {
    const tickedLine = drawOn(blankCrop(), (canvas) => {
      drawLine(canvas, [CROP_MARGIN, BASE_LINE_Y], [RIGHT_BORDER, BASE_LINE_Y], {
        thickness: LINE_THICKNESS,
      });
      for (const wallX of cellWallsFrom(CROP_MARGIN + CELL_WIDTH)) {
        drawLine(canvas, [wallX, BASE_LINE_Y - TICK_HEIGHT], [wallX, BASE_LINE_Y], {
          thickness: LINE_THICKNESS,
        });
      }
    });

    expect(hasCombCells(tickedLine)).toBe(true);
  });

  it('does not count the box’s own borders as cell walls', () => {
    const plainBox = drawOn(blankCrop(), drawBoxBorder);

    expect(hasCombCells(plainBox)).toBe(false);
  });

  it('does not take a box split in two for a comb', () => {
    const middleX = CROP_WIDTH / 2;
    const twoCells = drawOn(blankCrop(), (canvas) => {
      drawBoxBorder(canvas);
      drawLine(canvas, [middleX, CROP_MARGIN], [middleX, BASE_LINE_Y], { thickness: LINE_THICKNESS });
    });

    expect(hasCombCells(twoCells)).toBe(false);
  });

  it('does not take printed letters for cell walls', () => {
    const labelledBox = drawOn(blankCrop(), (canvas) => {
      drawBoxBorder(canvas);
      drawText(canvas, 'Bank No. HK 1111', [20, 40], { scale: 0.8, thickness: 2 });
    });

    expect(hasCombCells(labelledBox)).toBe(false);
  });

  it('finds no comb in an underline or a crop too narrow to hold one', () => {
    const underline = drawOn(blankCrop(), (canvas) => {
      drawLine(canvas, [CROP_MARGIN, BASE_LINE_Y], [RIGHT_BORDER, BASE_LINE_Y], {
        thickness: LINE_THICKNESS,
      });
    });

    expect(hasCombCells(underline)).toBe(false);
    expect(hasCombCells(whitePage(CROP_HEIGHT, 2 * CROP_MARGIN))).toBe(false);
  });
});
