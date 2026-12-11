import { deskewPage, measureTiltDegrees } from './deskew.js';
import { cv } from '../shared/openCv.js';
import type { Raster } from '../shared/raster.js';
import {
  drawOn,
  drawRectangle,
  drawText,
  makeBlankForm,
  rotatePage,
  whitePage,
} from '../test/forms.js';

const MAX_TILT_ERROR_DEGREES = 0.1;
const TILT_PAST_LIMIT_DEGREES = 20;
const TILT_TOO_SMALL_TO_TURN_DEGREES = 0.05;

const makeTextOnlyPage = (): Raster =>
  drawOn(whitePage(), (canvas) => {
    for (let row = 0; row < 12; row += 1) {
      drawText(canvas, `Terms and conditions clause ${row} applies`, [100, 150 + row * 80], {
        scale: 1,
        thickness: 2,
      });
    }
  });

const makeBoxGridPage = (): Raster =>
  drawOn(whitePage(), (canvas) => {
    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        const left = 100 + column * 370;
        const top = 150 + row * 120;
        drawRectangle(canvas, [left, top], [left + 330, top + 80], { thickness: 2 });
      }
    }
  });

const makeTickBoxPage = (): Raster =>
  drawOn(whitePage(), (canvas) => {
    for (let row = 0; row < 10; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        const left = 100 + column * 500;
        const top = 150 + row * 90;
        drawRectangle(canvas, [left, top], [left + 40, top + 40], { thickness: 2 });
        drawText(canvas, `Option ${row}${column}`, [left + 60, top + 35], {
          scale: 1,
          thickness: 2,
        });
      }
    }
  });

const tilt = (page: Raster, angleDegrees: number): Raster =>
  rotatePage(page, { angleDegrees, scale: 1 });

const expectTiltNear = (page: Raster, expectedDegrees: number): void => {
  expect(Math.abs(measureTiltDegrees(page) - expectedDegrees)).toBeLessThan(
    MAX_TILT_ERROR_DEGREES,
  );
};

const expectLeftAsItIs = (page: Raster): void => {
  const { image, tiltDegrees } = deskewPage(page);

  expect(image).toBe(page);
  expect(tiltDegrees).toBe(0);
};

const layouts = [
  ['a form of labels and underlines', makeBlankForm],
  ['a page of text only', makeTextOnlyPage],
  ['a grid of boxes', makeBoxGridPage],
  ['a grid of tick boxes with labels', makeTickBoxPage],
] as const;

describe('measureTiltDegrees', () => {
  it.each(layouts)('measures the tilt of %s', (_layout, makePage) => {
    const page = makePage();

    expectTiltNear(tilt(page, 3), 3);
    expectTiltNear(tilt(page, -7.5), -7.5);
    expectTiltNear(tilt(page, 14), 14);
  });

  it.each(layouts)('measures %s scanned level as level', (_layout, makePage) => {
    expect(measureTiltDegrees(makePage())).toBe(0);
  });

  it.each(layouts)('treats %s tilted past the limit as not measurable', (_layout, makePage) => {
    expect(measureTiltDegrees(tilt(makePage(), TILT_PAST_LIMIT_DEGREES))).toBe(0);
  });

  it('cannot measure a blank page', () => {
    expect(measureTiltDegrees(whitePage())).toBe(0);
  });

  it('cannot measure a page whose ink has no rows, such as a round stamp', () => {
    const stamp = drawOn(whitePage(), (canvas) => {
      cv.circle(canvas, new cv.Point(800, 600), 80, new cv.Scalar(0, 0, 0, 0), cv.FILLED);
    });

    expect(measureTiltDegrees(stamp)).toBe(0);
  });
});

describe('deskewPage', () => {
  it.each(layouts)('turns %s back to level', (_layout, makePage) => {
    const tilted = tilt(makePage(), -4);

    const { image: deskewed, tiltDegrees } = deskewPage(tilted);

    expect(Math.abs(tiltDegrees + 4)).toBeLessThan(MAX_TILT_ERROR_DEGREES);
    expect(deskewed.width).toBe(tilted.width);
    expect(deskewed.height).toBe(tilted.height);
    expectTiltNear(deskewed, 0);
  });

  it('keeps a grayscale page grayscale', () => {
    const tilted = tilt(makeBlankForm(), 2);
    const grayscale: Raster = {
      ...tilted,
      channels: 1,
      data: tilted.data.filter((_value, index) => index % 3 === 0),
    };

    const { image: deskewed } = deskewPage(grayscale);

    expect(deskewed.channels).toBe(1);
    expectTiltNear(deskewed, 0);
  });

  it('leaves a level page as it is', () => {
    const page = makeBlankForm();

    expectLeftAsItIs(page);
  });

  it('leaves a page tilted too little to be worth turning as it is', () => {
    const page = tilt(makeBlankForm(), TILT_TOO_SMALL_TO_TURN_DEGREES);

    expectLeftAsItIs(page);
  });

  it('leaves a page tilted past the limit as it is', () => {
    const page = tilt(makeBlankForm(), TILT_PAST_LIMIT_DEGREES);

    expectLeftAsItIs(page);
  });

  it('leaves a blank page as it is', () => {
    const page = whitePage();

    expectLeftAsItIs(page);
  });
});
