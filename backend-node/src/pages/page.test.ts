import sharp from 'sharp';
import { UnsupportedFileError } from '../shared/errors.js';
import { encodeImage, makeBlankForm } from '../test/forms.js';
import { makePdfOf, makeTextPdf } from '../test/pdf.js';
import {
  NORMALISED_PAGE_WIDTH,
  cropBox,
  decodeImage,
  encodeJpegDataUrl,
  enclosingBox,
  isBoxWithin,
  loadPageImages,
  normalisePageWidth,
  toGrayscale,
} from './page.js';
import { createRaster } from '../shared/raster.js';

const JPEG_START_OF_IMAGE = [0xff, 0xd8];
const MIN_PAGE_ASPECT_RATIO = 0.5;

describe('loadPageImages', () => {
  it('loads a PNG upload as one BGR page', async () => {
    const blankForm = makeBlankForm();

    const pages = await loadPageImages(await encodeImage(blankForm));

    expect(pages).toEqual([blankForm]);
  });

  it('renders every PDF page', async () => {
    const pages = await loadPageImages(makeTextPdf(2));

    expect(pages).toHaveLength(2);
    for (const page of pages) {
      expect(page.channels).toBe(3);
      expect(page.width).toBeGreaterThan(page.height * MIN_PAGE_ASPECT_RATIO);
    }
  });

  it('gives back each page of a PDF made from images', async () => {
    const blankForm = makeBlankForm();

    const pages = await loadPageImages(await makePdfOf([blankForm]));

    expect(pages.map((page) => [page.width, page.height])).toEqual([
      [blankForm.width, blankForm.height],
    ]);
  });

  it('rejects a PDF without pages', async () => {
    await expect(loadPageImages(Buffer.from('%PDF-1.7\n%%EOF'))).rejects.toThrow(
      UnsupportedFileError,
    );
  });

  it('rejects a PDF it cannot open', async () => {
    await expect(loadPageImages(Buffer.from('%PDF-not really'))).rejects.toThrow(
      UnsupportedFileError,
    );
  });

  it('rejects bytes that are not an image', async () => {
    await expect(loadPageImages(Buffer.from('definitely not an image'))).rejects.toThrow(
      UnsupportedFileError,
    );
  });

  it('rejects image formats the scanner does not read', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>');

    await expect(loadPageImages(svg)).rejects.toThrow(UnsupportedFileError);
  });
});

describe('decodeImage', () => {
  it('drops transparency and converts grey images to three channels', async () => {
    const greyWithAlpha = await sharp({
      create: { width: 3, height: 2, channels: 4, background: { r: 9, g: 9, b: 9, alpha: 0.5 } },
    })
      .png()
      .toBuffer();

    const image = await decodeImage(greyWithAlpha);

    expect(image).toMatchObject({ width: 3, height: 2, channels: 3 });
  });
});

describe('normalisePageWidth', () => {
  it.each([800, NORMALISED_PAGE_WIDTH, 3000])(
    'scales a %ipx-wide page to the normalised width and keeps its aspect ratio',
    (sourceWidth) => {
      const image = createRaster(sourceWidth, sourceWidth * 2, 3);

      const normalised = normalisePageWidth(image);

      expect([normalised.width, normalised.height]).toEqual([
        NORMALISED_PAGE_WIDTH,
        NORMALISED_PAGE_WIDTH * 2,
      ]);
    },
  );
});

describe('cropBox', () => {
  it('clips the margin to the image edges', () => {
    const image = createRaster(200, 100, 3);

    const crop = cropBox(image, { x: 5, y: 5, width: 190, height: 90 }, 20);

    expect([crop.width, crop.height]).toEqual([200, 100]);
  });
});

describe('isBoxWithin', () => {
  it('checks the right and bottom edges', () => {
    expect(isBoxWithin({ x: 0, y: 0, width: 100, height: 50 }, 100, 50)).toBe(true);
    expect(isBoxWithin({ x: 1, y: 0, width: 100, height: 50 }, 100, 50)).toBe(false);
  });
});

describe('enclosingBox', () => {
  it('covers every box', () => {
    const enclosing = enclosingBox([
      { x: 10, y: 20, width: 5, height: 5 },
      { x: 2, y: 30, width: 20, height: 4 },
    ]);

    expect(enclosing).toEqual({ x: 2, y: 20, width: 20, height: 14 });
  });
});

describe('encodeJpegDataUrl', () => {
  it('encodes the preview as a JPEG data URL', async () => {
    const dataUrl = await encodeJpegDataUrl(makeBlankForm());

    const [prefix, encoded] = dataUrl.split(',', 2);
    expect(prefix).toBe('data:image/jpeg;base64');
    expect([...Buffer.from(encoded ?? '', 'base64').subarray(0, 2)]).toEqual(JPEG_START_OF_IMAGE);
  });
});

describe('toGrayscale', () => {
  it('passes single-channel images through unchanged', () => {
    const gray = createRaster(10, 10, 1);

    expect(toGrayscale(gray)).toBe(gray);
  });

  it('converts a colour image to one channel', () => {
    const gray = toGrayscale(createRaster(4, 3, 3, 200));

    expect(gray).toMatchObject({ width: 4, height: 3, channels: 1 });
    expect(gray.data.every((value) => value === 200)).toBe(true);
  });
});
