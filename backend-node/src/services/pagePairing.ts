import {
  MIN_INLIER_MATCHES,
  countSharedFeatures,
  findPageFeatures,
  type PageFeatures,
} from '../imaging/alignment.js';
import { readPageNumber } from '../imaging/pageMarks.js';
import type { Raster } from '../imaging/raster.js';
import { sortedBy } from '../utils/ordering.js';

export type PagePair = {
  templatePageIndex: number;
  scanPageIndex: number;
};

type ContentMatch = {
  sharedFeatureCount: number;
  scanPageIndex: number;
  templatePageIndex: number;
};

type UnpairedPages = {
  unmarkedScanPageIndexes: number[];
  templatePageIndexes: number[];
};

/** Most shared features first; on a tie, keep the scan's own page order. */
const preferenceOf = (match: ContentMatch): readonly number[] => [
  -match.sharedFeatureCount,
  Math.abs(match.scanPageIndex - match.templatePageIndex),
  match.scanPageIndex,
];

/**
 * Find which template page each scanned page is, so pages can be left out or reordered.
 *
 * Pages are paired by their printed page marks. A scanned page whose marks can't be read
 * is paired by matching printed content, and last by position when the scan has exactly
 * as many pages as the template. Scanned pages that match no template page are left out.
 */
export const pairScannedPages = (scannedPages: Raster[], blankPages: Raster[]): PagePair[] => {
  const scanPageNumbers = scannedPages.map(readPageNumber);
  const pairs = pairByPageMarks(scanPageNumbers, blankPages);
  pairs.push(
    ...pairByPrintedContent(
      scannedPages,
      blankPages,
      findUnpaired(pairs, scanPageNumbers, blankPages),
    ),
  );
  if (scannedPages.length === blankPages.length) {
    pairs.push(...pairByPosition(findUnpaired(pairs, scanPageNumbers, blankPages)));
  }
  return sortedBy(pairs, (pair) => pair.templatePageIndex);
};

/** Scanned pages with readable marks never fall back: a duplicate page must not be guessed. */
const findUnpaired = (
  pairs: PagePair[],
  scanPageNumbers: (number | null)[],
  blankPages: Raster[],
): UnpairedPages => {
  const pairedScans = new Set(pairs.map((pair) => pair.scanPageIndex));
  const pairedTemplates = new Set(pairs.map((pair) => pair.templatePageIndex));
  return {
    unmarkedScanPageIndexes: scanPageNumbers.flatMap((pageNumber, index) =>
      pageNumber === null && !pairedScans.has(index) ? [index] : [],
    ),
    templatePageIndexes: blankPages.flatMap((_page, index) =>
      pairedTemplates.has(index) ? [] : [index],
    ),
  };
};

const pairByPageMarks = (scanPageNumbers: (number | null)[], blankPages: Raster[]): PagePair[] => {
  const templateIndexByNumber = new Map<number, number>();
  blankPages.forEach((blankPage, templateIndex) => {
    const pageNumber = readPageNumber(blankPage);
    if (pageNumber !== null && !templateIndexByNumber.has(pageNumber)) {
      templateIndexByNumber.set(pageNumber, templateIndex);
    }
  });

  const pairs: PagePair[] = [];
  scanPageNumbers.forEach((pageNumber, scanIndex) => {
    const templateIndex = pageNumber === null ? undefined : templateIndexByNumber.get(pageNumber);
    if (pageNumber === null || templateIndex === undefined) {
      return;
    }
    templateIndexByNumber.delete(pageNumber);
    pairs.push({ templatePageIndex: templateIndex, scanPageIndex: scanIndex });
  });
  return pairs;
};

const findFeaturesByIndex = (pages: Raster[], indexes: number[]): Map<number, PageFeatures> =>
  new Map(
    indexes.flatMap((index) => {
      const page = pages[index];
      return page === undefined ? [] : [[index, findPageFeatures(page)] as const];
    }),
  );

const pairByPrintedContent = (
  scannedPages: Raster[],
  blankPages: Raster[],
  unpaired: UnpairedPages,
): PagePair[] => {
  if (unpaired.unmarkedScanPageIndexes.length === 0 || unpaired.templatePageIndexes.length === 0) {
    return [];
  }
  const scanFeatures = findFeaturesByIndex(scannedPages, unpaired.unmarkedScanPageIndexes);
  const templateFeatures = findFeaturesByIndex(blankPages, unpaired.templatePageIndexes);
  const matches: ContentMatch[] = [...scanFeatures].flatMap(([scanIndex, scan]) =>
    [...templateFeatures].map(([templateIndex, template]) => ({
      sharedFeatureCount: countSharedFeatures(scan, template),
      scanPageIndex: scanIndex,
      templatePageIndex: templateIndex,
    })),
  );
  const confidentMatches = matches.filter(
    (match) => match.sharedFeatureCount >= MIN_INLIER_MATCHES,
  );
  return takeBestMatches(confidentMatches);
};

const takeBestMatches = (matches: ContentMatch[]): PagePair[] => {
  const pairs: PagePair[] = [];
  const pairedScans = new Set<number>();
  const pairedTemplates = new Set<number>();
  for (const match of sortedBy(matches, preferenceOf)) {
    if (pairedScans.has(match.scanPageIndex) || pairedTemplates.has(match.templatePageIndex)) {
      continue;
    }
    pairedScans.add(match.scanPageIndex);
    pairedTemplates.add(match.templatePageIndex);
    pairs.push({
      templatePageIndex: match.templatePageIndex,
      scanPageIndex: match.scanPageIndex,
    });
  }
  return pairs;
};

const pairByPosition = (unpaired: UnpairedPages): PagePair[] => {
  const freeTemplateIndexes = new Set(unpaired.templatePageIndexes);
  return unpaired.unmarkedScanPageIndexes
    .filter((scanIndex) => freeTemplateIndexes.has(scanIndex))
    .map((scanIndex) => ({ templatePageIndex: scanIndex, scanPageIndex: scanIndex }));
};
