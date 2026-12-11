import type { EngineReading, ExtractedField, FieldType } from '../shared/schemas.js';

const WHITESPACE_RUN_PATTERN = /\s+/gu;

/** One field's value as read, next to the value a person wrote down as correct. */
export type FieldReadingScore = {
  key: string;
  fieldType: FieldType;
  expected: string;
  actual: string;
  isExact: boolean;
  characterErrors: number;
  expectedLength: number;
  /** Marked confirmed although the value is wrong: nobody would be asked to check it. */
  isConfirmedWrong: boolean;
  status: ExtractedField['status'];
  confidence: number;
  readDurationMs: number;
  /** Which engines and models read the value, to tell their mistakes apart. */
  readings: EngineReading[];
};

/** How well a group of fields was read. */
export type ReadingSummary = {
  fieldCount: number;
  exactCount: number;
  exactRate: number;
  characterErrorRate: number;
  confirmedWrongCount: number;
  totalReadDurationMs: number;
  meanReadDurationMs: number;
};

/**
 * Full-width letters and digits become plain ones, and any run of spaces or line breaks becomes
 * one space, so a name written over two lines matches the same name on one.
 */
export const normaliseForComparison = (text: string): string =>
  text.normalize('NFKC').replaceAll(WHITESPACE_RUN_PATTERN, ' ').trim();

/** Fewest single-character insertions, deletions or substitutions turning one text into the other. */
export const countEditDistance = (source: string, target: string): number => {
  const targetCharacters = Array.from(target);
  let previousRow = targetCharacters.map((_character, index) => index + 1);
  let distance = targetCharacters.length;
  Array.from(source).forEach((sourceCharacter, sourceIndex) => {
    let diagonal = sourceIndex;
    let left = sourceIndex + 1;
    previousRow = previousRow.map((above, targetIndex) => {
      const substitutionCost = sourceCharacter === targetCharacters[targetIndex] ? 0 : 1;
      const cell = Math.min(diagonal + substitutionCost, above + 1, left + 1);
      diagonal = above;
      left = cell;
      return cell;
    });
    distance = left;
  });
  return distance;
};

export const scoreFieldReading = (field: ExtractedField, expectedValue: string): FieldReadingScore => {
  const expected = normaliseForComparison(expectedValue);
  const actual = normaliseForComparison(field.value);
  const isExact = expected === actual;
  return {
    key: field.key,
    fieldType: field.fieldType,
    expected,
    actual,
    isExact,
    characterErrors: countEditDistance(expected, actual),
    expectedLength: Array.from(expected).length,
    isConfirmedWrong: !isExact && field.status === 'confirmed',
    status: field.status,
    confidence: field.confidence,
    readDurationMs: field.readDurationMs,
    readings: field.readings,
  };
};

const describeEngineReading = ({ engine, model, fellBackFrom }: EngineReading): string => {
  const readBy = `${engine} (${model})`;
  return fellBackFrom === undefined ? readBy : `${readBy} after ${fellBackFrom} did not answer`;
};

/** Which engines and models read a value, such as `read by paddle (PP-OCRv6_medium_rec)`. */
export const describeReadBy = (readings: readonly EngineReading[]): string =>
  readings.length === 0
    ? 'not read'
    : `read by ${readings.map(describeEngineReading).join(', ')}`;

const safeRatio = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole);

const sumOf = (scores: readonly FieldReadingScore[], valueOf: (score: FieldReadingScore) => number) =>
  scores.reduce((total, score) => total + valueOf(score), 0);

/**
 * The character error rate counts every wrong, missing or extra character against all the
 * characters that should have been read, so one long misread name weighs more than a wrong digit.
 */
export const summariseReadings = (scores: readonly FieldReadingScore[]): ReadingSummary => {
  const exactCount = scores.filter((score) => score.isExact).length;
  const totalReadDurationMs = sumOf(scores, (score) => score.readDurationMs);
  return {
    fieldCount: scores.length,
    exactCount,
    exactRate: safeRatio(exactCount, scores.length),
    characterErrorRate: safeRatio(
      sumOf(scores, (score) => score.characterErrors),
      sumOf(scores, (score) => score.expectedLength),
    ),
    confirmedWrongCount: scores.filter((score) => score.isConfirmedWrong).length,
    totalReadDurationMs,
    meanReadDurationMs: safeRatio(totalReadDurationMs, scores.length),
  };
};

/** One summary per field type, in the order the types first appear. */
export const summariseReadingsByFieldType = (
  scores: readonly FieldReadingScore[],
): Map<FieldType, ReadingSummary> => {
  const scoresByType = new Map<FieldType, FieldReadingScore[]>();
  for (const score of scores) {
    scoresByType.set(score.fieldType, [...(scoresByType.get(score.fieldType) ?? []), score]);
  }
  return new Map(
    [...scoresByType].map(([fieldType, typeScores]) => [fieldType, summariseReadings(typeScores)]),
  );
};
