import { cv } from '../imaging/openCv.js';
import type { Raster } from '../imaging/raster.js';
import { addPageMarks, drawOn, drawText, makeBlankForm, whitePage } from '../test/forms.js';
import { pairScannedPages, type PagePair } from './pagePairing.js';

const makeTermsPage = (): Raster =>
  drawOn(whitePage(), (canvas) => {
    for (let row = 0; row < 8; row += 1) {
      const text = `TERM ${row + 1}: CONDITIONS APPLY ${row * 13} WXYZ`;
      drawText(canvas, text, [120, 150 + row * 110], {
        font: cv.FONT_HERSHEY_DUPLEX,
        scale: 1.3,
        thickness: 2,
      });
    }
  });

const pairsOf = (...scanToTemplate: [number, number][]): PagePair[] =>
  scanToTemplate.map(([scanPageIndex, templatePageIndex]) => ({
    scanPageIndex,
    templatePageIndex,
  }));

const pick = (pages: Raster[], ...indexes: number[]): Raster[] =>
  indexes.map((index) => {
    const page = pages[index];
    if (page === undefined) {
      throw new RangeError(`No page ${index}`);
    }
    return page;
  });

const markedPages = (...pageNumbers: number[]): Raster[] => {
  const blankForm = makeBlankForm();
  return pageNumbers.map((pageNumber) => addPageMarks(blankForm, pageNumber));
};

describe('pairScannedPages', () => {
  it('pairs reordered pages by their marks and allows pages to be left out', () => {
    const blankPages = markedPages(1, 2, 3);

    expect(pairScannedPages(pick(blankPages, 2, 0), blankPages)).toEqual(
      pairsOf([1, 0], [0, 2]),
    );
  });

  it('skips a duplicate page instead of guessing where it goes', () => {
    const blankPages = markedPages(1, 2);

    expect(pairScannedPages(pick(blankPages, 0, 0), blankPages)).toEqual(pairsOf([0, 0]));
  });

  it('skips a marked page the template does not have', () => {
    const blankPages = markedPages(1);

    expect(pairScannedPages([...markedPages(5), ...blankPages], blankPages)).toEqual(
      pairsOf([1, 0]),
    );
  });

  it('pairs unmarked pages by their printed content', () => {
    const blankForm = makeBlankForm();
    const blankPages = [blankForm, makeTermsPage()];
    const scannedPages = [makeTermsPage(), makeBlankForm()];

    expect(pairScannedPages(scannedPages, blankPages)).toEqual(pairsOf([1, 0], [0, 1]));
  });

  it('falls back to page order when nothing else matches', () => {
    const blankPages = [makeTermsPage(), makeTermsPage()];
    const scannedPages = [whitePage(), whitePage()];

    expect(pairScannedPages(scannedPages, blankPages)).toEqual(pairsOf([0, 0], [1, 1]));
  });

  it('leaves out an unrecognised page when the page counts differ', () => {
    const blankPages = markedPages(1);

    expect(pairScannedPages([whitePage(), ...blankPages], blankPages)).toEqual(pairsOf([1, 0]));
  });

  it('pairs an unrecognised page with the free page in its position', () => {
    const blankPages = markedPages(1, 2);

    expect(pairScannedPages([...pick(blankPages, 0), whitePage()], blankPages)).toEqual(
      pairsOf([0, 0], [1, 1]),
    );
  });

  it('never reuses a paired template page when falling back to position', () => {
    const blankPages = markedPages(1, 2);

    expect(pairScannedPages([whitePage(), ...pick(blankPages, 0)], blankPages)).toEqual(
      pairsOf([1, 0]),
    );
  });
});
