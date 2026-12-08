import * as mupdf from 'mupdf';
import { PDF_RENDER_DPI, POINTS_PER_INCH, encodePng } from '../imaging/page.js';
import type { Raster } from '../imaging/raster.js';

const A4_MEDIA_BOX: [number, number, number, number] = [0, 0, 595, 842];
const NO_ROTATION = 0;
const APPEND = -1;

const saveDocument = (document: mupdf.PDFDocument): Buffer =>
  Buffer.from(document.saveToBuffer('').asUint8Array());

/** Size each PDF page to its image, so rendering gives back the same layout. */
export const makePdfOf = async (pages: Raster[]): Promise<Buffer> => {
  const document = new mupdf.PDFDocument();
  const pointsPerPixel = POINTS_PER_INCH / PDF_RENDER_DPI;
  for (const page of pages) {
    const width = page.width * pointsPerPixel;
    const height = page.height * pointsPerPixel;
    const image = document.addImage(new mupdf.Image(await encodePng(page)));
    const resources = document.addObject({ XObject: { Page: image } });
    const contents = `q ${width} 0 0 ${height} 0 0 cm /Page Do Q`;
    const pdfPage = document.addPage([0, 0, width, height], NO_ROTATION, resources, contents);
    document.insertPage(APPEND, pdfPage);
  }
  return saveDocument(document);
};

export const makeTextPdf = (pageCount: number): Buffer => {
  const document = new mupdf.PDFDocument();
  const font = document.addSimpleFont(new mupdf.Font('Helvetica'));
  const resources = document.addObject({ Font: { Body: font } });
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const contents = 'BT /Body 11 Tf 72 770 Td (Name:) Tj ET';
    const page = document.addPage(A4_MEDIA_BOX, NO_ROTATION, resources, contents);
    document.insertPage(APPEND, page);
  }
  return saveDocument(document);
};
