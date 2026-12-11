import * as mupdf from 'mupdf';
import sharp from 'sharp';
import { bottomEdge, createBoundingBox, rightEdge } from '../shared/boundingBox.js';
import { UnsupportedFileError } from '../shared/errors.js';
import type { BoundingBox } from '../shared/schemas.js';
import { roundHalfToEven } from '../shared/rounding.js';
import { cv } from '../shared/openCv.js';
import { fromMat, sliceRaster, toMat, withMatScope, type Raster } from '../shared/raster.js';

// A4 width at 200 DPI: enough resolution for handwriting while keeping OCR fast.
export const NORMALISED_PAGE_WIDTH = 1654;
export const PDF_RENDER_DPI = 200;
export const POINTS_PER_INCH = 72;
const PDF_SIGNATURE = '%PDF';
const PREVIEW_JPEG_QUALITY = 85;
export const WHITE_BGR = [255, 255, 255, 0] as const;
const BGR_CHANNELS = 3;
// The formats OpenCV reads; sharp could also render SVG, which an uploaded form never is.
const READABLE_IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'tiff']);

const swapRedAndBlue = (pixels: Uint8Array | Uint8ClampedArray): Uint8Array => {
  const swapped = new Uint8Array(pixels.length);
  for (let index = 0; index < pixels.length; index += BGR_CHANNELS) {
    swapped[index] = pixels[index + 2] ?? 0;
    swapped[index + 1] = pixels[index + 1] ?? 0;
    swapped[index + 2] = pixels[index] ?? 0;
  }
  return swapped;
};

/** Decode an image as 8-bit BGR, ignoring alpha and colour profiles but honouring EXIF rotation. */
export const decodeImage = async (content: Uint8Array): Promise<Raster | null> => {
  try {
    const image = sharp(content, { ignoreIcc: true });
    const { format } = await image.metadata();
    if (format === undefined || !READABLE_IMAGE_FORMATS.has(format)) {
      return null;
    }
    const { data, info } = await image
      .autoOrient()
      .removeAlpha()
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, channels: 3, data: swapRedAndBlue(data) };
  } catch {
    return null;
  }
};

const startsWithPdfSignature = (content: Uint8Array): boolean =>
  Buffer.from(content.subarray(0, PDF_SIGNATURE.length)).toString('latin1') === PDF_SIGNATURE;

/** Decode an uploaded image as one page, or every page of a PDF, into BGR rasters. */
export const loadPageImages = async (content: Uint8Array): Promise<Raster[]> => {
  if (startsWithPdfSignature(content)) {
    return renderPdfPages(content);
  }
  const image = await decodeImage(content);
  if (image === null) {
    throw new UnsupportedFileError();
  }
  return [image];
};

const openPdf = (content: Uint8Array): mupdf.Document => {
  try {
    return mupdf.Document.openDocument(content, 'application/pdf');
  } catch {
    throw new UnsupportedFileError();
  }
};

const renderPdfPages = (content: Uint8Array): Raster[] => {
  const document = openPdf(content);
  try {
    const pageCount = document.countPages();
    if (pageCount === 0) {
      throw new UnsupportedFileError('The PDF has no pages.');
    }
    return Array.from({ length: pageCount }, (_unused, pageIndex) =>
      renderPdfPage(document, pageIndex),
    );
  } finally {
    document.destroy();
  }
};

const renderPdfPage = (document: mupdf.Document, pageIndex: number): Raster => {
  const page = document.loadPage(pageIndex);
  const scale = PDF_RENDER_DPI / POINTS_PER_INCH;
  const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB);
  try {
    return {
      width: pixmap.getWidth(),
      height: pixmap.getHeight(),
      channels: 3,
      data: swapRedAndBlue(pixmap.getPixels()),
    };
  } finally {
    pixmap.destroy();
    page.destroy();
  }
};

export const normalisePageWidth = (image: Raster): Raster => {
  if (image.width === NORMALISED_PAGE_WIDTH) {
    return image;
  }
  const scale = NORMALISED_PAGE_WIDTH / image.width;
  const interpolation = scale < 1 ? cv.INTER_AREA : cv.INTER_CUBIC;
  const size = new cv.Size(NORMALISED_PAGE_WIDTH, roundHalfToEven(image.height * scale));
  return withMatScope((track) => {
    const resized = track(new cv.Mat());
    cv.resize(toMat(image, track), resized, size, 0, 0, interpolation);
    return fromMat(resized);
  });
};

export const cropBox = (image: Raster, box: BoundingBox, margin = 0): Raster => {
  const left = Math.max(box.x - margin, 0);
  const top = Math.max(box.y - margin, 0);
  const right = Math.min(rightEdge(box) + margin, image.width);
  const bottom = Math.min(bottomEdge(box) + margin, image.height);
  return sliceRaster(image, { top, bottom }, { left, right });
};

export const isBoxWithin = (box: BoundingBox, width: number, height: number): boolean =>
  rightEdge(box) <= width && bottomEdge(box) <= height;

export const enclosingBox = (boxes: readonly BoundingBox[]): BoundingBox => {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map(rightEdge));
  const bottom = Math.max(...boxes.map(bottomEdge));
  return createBoundingBox({ x: left, y: top, width: right - left, height: bottom - top });
};

const toSharpInput = (image: Raster) =>
  sharp(image.channels === 1 ? image.data : swapRedAndBlue(image.data), {
    raw: { width: image.width, height: image.height, channels: image.channels },
  });

export const encodePng = async (image: Raster): Promise<Buffer> =>
  toSharpInput(image).png().toBuffer();

export const encodeJpegDataUrl = async (image: Raster): Promise<string> => {
  const jpeg = await toSharpInput(image).jpeg({ quality: PREVIEW_JPEG_QUALITY }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
};

export const toGrayscale = (image: Raster): Raster => {
  if (image.channels === 1) {
    return image;
  }
  return withMatScope((track) => {
    const gray = track(new cv.Mat());
    cv.cvtColor(toMat(image, track), gray, cv.COLOR_BGR2GRAY);
    return fromMat(gray);
  });
};
