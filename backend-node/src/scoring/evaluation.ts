import { bottomEdge, rightEdge } from '../shared/boundingBox.js';
import type { BoundingBox, TemplateField } from '../shared/schemas.js';
import { sortedBy } from '../shared/ordering.js';

// Intersection over union: a detected box must cover most of the saved box and not much more,
// so a thin strip beside a big signature box doesn't count as finding it.
const MIN_FIELD_MATCH_OVERLAP = 0.5;

export type FieldMatch = {
  expected: TemplateField;
  detected: TemplateField;
};

export const isSameKind = ({ expected, detected }: FieldMatch): boolean =>
  expected.fieldType === detected.fieldType &&
  expected.options.length === detected.options.length;

/** How closely detection on a blank form reproduces the fields saved in its template. */
export type DetectionScore = {
  templateName: string;
  matches: FieldMatch[];
  missed: TemplateField[];
  madeUp: TemplateField[];
  expectedCount: number;
  detectedCount: number;
  differentKind: FieldMatch[];
  recall: number;
  precision: number;
};

type CandidatePair = {
  overlap: number;
  expectedIndex: number;
  detectedIndex: number;
};

/** Pair each saved field with a detected one, taking the most-overlapping pairs first. */
export const scoreDetection = (
  templateName: string,
  { expected, detected }: { expected: TemplateField[]; detected: TemplateField[] },
): DetectionScore => {
  const matchedExpected = new Set<number>();
  const matchedDetected = new Set<number>();
  const matches: FieldMatch[] = [];
  for (const pair of findCandidatePairs(expected, detected)) {
    if (matchedExpected.has(pair.expectedIndex) || matchedDetected.has(pair.detectedIndex)) {
      continue;
    }
    const expectedField = expected[pair.expectedIndex];
    const detectedField = detected[pair.detectedIndex];
    if (expectedField === undefined || detectedField === undefined) {
      continue;
    }
    matchedExpected.add(pair.expectedIndex);
    matchedDetected.add(pair.detectedIndex);
    matches.push({ expected: expectedField, detected: detectedField });
  }
  const missed = expected.filter((_field, index) => !matchedExpected.has(index));
  const madeUp = detected.filter((_field, index) => !matchedDetected.has(index));
  const expectedCount = matches.length + missed.length;
  const detectedCount = matches.length + madeUp.length;
  return {
    templateName,
    matches,
    missed,
    madeUp,
    expectedCount,
    detectedCount,
    differentKind: matches.filter((match) => !isSameKind(match)),
    recall: safeRatio(matches.length, expectedCount),
    precision: safeRatio(matches.length, detectedCount),
  };
};

const findCandidatePairs = (
  expected: TemplateField[],
  detected: TemplateField[],
): CandidatePair[] => {
  const pairs: CandidatePair[] = [];
  expected.forEach((expectedField, expectedIndex) => {
    detected.forEach((detectedField, detectedIndex) => {
      const overlap = overlapOnSamePage(expectedField, detectedField);
      if (overlap >= MIN_FIELD_MATCH_OVERLAP) {
        pairs.push({ overlap, expectedIndex, detectedIndex });
      }
    });
  });
  return sortedBy(pairs, (pair) => -pair.overlap);
};

const overlapOnSamePage = (first: TemplateField, second: TemplateField): number => {
  if (first.pageIndex !== second.pageIndex) {
    return 0;
  }
  return intersectionOverUnion(first.box, second.box);
};

export const intersectionOverUnion = (first: BoundingBox, second: BoundingBox): number => {
  const overlapWidth =
    Math.min(rightEdge(first), rightEdge(second)) - Math.max(first.x, second.x);
  const overlapHeight =
    Math.min(bottomEdge(first), bottomEdge(second)) - Math.max(first.y, second.y);
  if (overlapWidth <= 0 || overlapHeight <= 0) {
    return 0;
  }
  const overlapArea = overlapWidth * overlapHeight;
  const unionArea = first.width * first.height + second.width * second.height - overlapArea;
  return overlapArea / unionArea;
};

const safeRatio = (numerator: number, denominator: number): number =>
  denominator === 0 ? 0 : numerator / denominator;
