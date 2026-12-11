import type { Mat } from '@techstark/opencv-js';
import sharp from 'sharp';
import { cv } from '../shared/openCv.js';
import { NORMALISED_PAGE_WIDTH, encodePng } from '../pages/page.js';
import {
  createRaster,
  fromMat,
  toMat,
  withMatScope,
  type Raster,
  type TrackMat,
} from '../shared/raster.js';
import type { BoundingBox } from '../shared/schemas.js';

export const PAGE_HEIGHT = 1200;
export const WHITE_LEVEL = 255;

export type Colour = readonly [blue: number, green: number, red: number];
export const BLACK: Colour = [0, 0, 0];
export const WHITE: Colour = [255, 255, 255];
export const HANDWRITING_INK: Colour = [120, 40, 20];
const JPEG_TEST_QUALITY = 95;

export const NAME_LABEL_BOX: BoundingBox = { x: 100, y: 200, width: 200, height: 40 };
export const NAME_UNDERLINE_Y = 240;
export const NAME_UNDERLINE_LEFT = 320;
export const NAME_UNDERLINE_RIGHT = 1200;
export const NAME_ANSWER_BOX: BoundingBox = { x: 318, y: 166, width: 885, height: 77 };

export const PAGE_MARK_SIZE_PX = 38;
export const PAGE_MARK_TOP_FROM_BOTTOM_PX = 100;
const LEFT_CORNER_MARK_X = 71;
export const FIRST_NUMBER_MARK_X = 197;
const NUMBER_MARK_PITCH_PX = 63;
const RIGHT_CORNER_MARK_X = 1544;

export type Point = readonly [x: number, y: number];

const toScalar = ([blue, green, red]: Colour) => new cv.Scalar(blue, green, red, 0);
const toPoint = ([x, y]: Point) => new cv.Point(x, y);

/** Draw on a copy of the page with OpenCV, the way the Python tests drew their forms. */
export const drawOn = (page: Raster, draw: (canvas: Mat, track: TrackMat) => void): Raster =>
  withMatScope((track) => {
    const canvas = toMat(page, track);
    draw(canvas, track);
    return fromMat(canvas);
  });

export const drawRectangle = (
  canvas: Mat,
  topLeft: Point,
  bottomRight: Point,
  { colour = BLACK, thickness }: { colour?: Colour; thickness: number },
): void => {
  cv.rectangle(canvas, toPoint(topLeft), toPoint(bottomRight), toScalar(colour), thickness);
};

export const drawLine = (
  canvas: Mat,
  start: Point,
  end: Point,
  { colour = BLACK, thickness }: { colour?: Colour; thickness: number },
): void => {
  cv.line(canvas, toPoint(start), toPoint(end), toScalar(colour), thickness);
};

type TextStyle = {
  font?: number;
  scale: number;
  colour?: Colour;
  thickness: number;
};

export const drawText = (
  canvas: Mat,
  text: string,
  baselineStart: Point,
  { font = cv.FONT_HERSHEY_SIMPLEX, scale, colour = BLACK, thickness }: TextStyle,
): void => {
  cv.putText(canvas, text, toPoint(baselineStart), font, scale, toScalar(colour), thickness);
};

export const whitePage = (height = PAGE_HEIGHT, width = NORMALISED_PAGE_WIDTH): Raster =>
  createRaster(width, height, 3, WHITE_LEVEL);

/** A synthetic form: a title, a 'Name:' label with an underline, and textured anchors. */
export const makeBlankForm = (): Raster =>
  drawOn(whitePage(), (canvas) => {
    drawText(canvas, 'APPLICATION FORM', [100, 120], { scale: 2, thickness: 4 });
    drawText(canvas, 'Name:', [100, 235], { scale: 1.2, thickness: 3 });
    const underlineStart = [NAME_UNDERLINE_LEFT, NAME_UNDERLINE_Y] as const;
    const underlineEnd = [NAME_UNDERLINE_RIGHT, NAME_UNDERLINE_Y] as const;
    drawLine(canvas, underlineStart, underlineEnd, { thickness: 3 });
    for (let row = 0; row < 6; row += 1) {
      drawText(canvas, `SECTION ${row} DETAILS AND NOTES ${row * 7}`, [100, 400 + row * 120], {
        scale: 1.4,
        thickness: 3,
      });
    }
  });

/** Print the forms' page marks: a square in each bottom corner, one square per page number. */
export const addPageMarks = (page: Raster, pageNumber: number): Raster =>
  drawOn(page, (canvas) => {
    const top = page.height - PAGE_MARK_TOP_FROM_BOTTOM_PX;
    const numberMarkLefts = Array.from(
      { length: pageNumber },
      (_unused, index) => FIRST_NUMBER_MARK_X + index * NUMBER_MARK_PITCH_PX,
    );
    for (const left of [LEFT_CORNER_MARK_X, ...numberMarkLefts, RIGHT_CORNER_MARK_X]) {
      drawRectangle(canvas, [left, top], [left + PAGE_MARK_SIZE_PX, top + PAGE_MARK_SIZE_PX], {
        thickness: cv.FILLED,
      });
    }
  });

export const writeOnForm = (page: Raster, text: string): Raster =>
  drawOn(page, (canvas) => {
    drawText(canvas, text, [360, 228], {
      font: cv.FONT_HERSHEY_SCRIPT_SIMPLEX,
      scale: 1.4,
      colour: HANDWRITING_INK,
      thickness: 3,
    });
  });

export const encodeImage = async (
  page: Raster,
  format: 'png' | 'jpeg' = 'png',
): Promise<Buffer> => {
  if (format === 'png') {
    return encodePng(page);
  }
  const rgb = Buffer.from(page.data);
  for (let index = 0; index < rgb.length; index += 3) {
    [rgb[index], rgb[index + 2]] = [rgb[index + 2] ?? 0, rgb[index] ?? 0];
  }
  return sharp(rgb, { raw: { width: page.width, height: page.height, channels: 3 } })
    .jpeg({ quality: JPEG_TEST_QUALITY })
    .toBuffer();
};

type AffineOptions = {
  angleDegrees: number;
  scale: number;
  shift?: Point;
  borderColour?: Colour;
};

/** Rotate and scale the page about its centre, then shift it, as a scanner might. */
export const rotatePage = (
  page: Raster,
  { angleDegrees, scale, shift = [0, 0], borderColour = WHITE }: AffineOptions,
): Raster =>
  withMatScope((track) => {
    const centre = new cv.Point(page.width / 2, page.height / 2);
    const transform = track(cv.getRotationMatrix2D(centre, angleDegrees, scale));
    transform.data64F[2] = (transform.data64F[2] ?? 0) + shift[0];
    transform.data64F[5] = (transform.data64F[5] ?? 0) + shift[1];
    const output = track(new cv.Mat());
    cv.warpAffine(
      toMat(page, track),
      output,
      transform,
      new cv.Size(page.width, page.height),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      toScalar(borderColour),
    );
    return fromMat(output);
  });

export const shiftPage = (page: Raster, [shiftX, shiftY]: Point): Raster =>
  withMatScope((track) => {
    const transform = track(cv.matFromArray(2, 3, cv.CV_32F, [1, 0, shiftX, 0, 1, shiftY]));
    const output = track(new cv.Mat());
    cv.warpAffine(
      toMat(page, track),
      output,
      transform,
      new cv.Size(page.width, page.height),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      toScalar(WHITE),
    );
    return fromMat(output);
  });
