import { parse } from 'node:path';
import { PaddleModelUnavailableError } from '../shared/errors.js';
import { cv } from '../shared/openCv.js';
import {
  fromMat,
  isEmptyRaster,
  toMat,
  withMatScope,
  type Raster,
  type RowRange,
} from '../shared/raster.js';
import { cropToWriting } from '../fields/writingBox.js';
import { splitIntoWritingLines } from '../fields/writingLines.js';
import { millisecondsSince, startTimer } from '../shared/timing.js';
import type { AllowedCharacters } from './allowedCharacters.js';
import type { WritingLines } from '../shared/schemas.js';
import {
  NO_WRITING_LINES_FOUND,
  type DetectedWritingLines,
  type WritingLineFinder,
} from './paddleDetection.js';
import type { CropReader, ReadCropOptions, Reading } from './types.js';

export const PADDLE_ENGINE_NAME = 'paddle';
export const COLOUR_CHANNEL_COUNT = 3;
// PaddleOCR recognition models were trained on lines 48 px high, padded to at least 320 px wide.
export const MODEL_INPUT_HEIGHT_PX = 48;
export const MIN_MODEL_INPUT_WIDTH_PX = 320;
const MAX_PIXEL_VALUE = 255;
const NORMALISATION_MEAN = 0.5;
const NORMALISATION_SPREAD = 0.5;
const BLANK_CLASS_INDEX = 0;
const SPACE_CHARACTER = ' ';
const UNREADABLE_CONFIDENCE = 0;
const LINE_BREAK_PATTERN = /\r?\n/;

/** A crop as the model takes it: BGR planes, one after another, scaled to -1…1. */
export type ModelInput = { pixels: Float32Array; width: number };

/** For each step along the line, how likely each character class is. */
export type ClassProbabilities = { values: Float32Array; stepCount: number; classCount: number };

export type RecognitionModel = { classify: (input: ModelInput) => Promise<ClassProbabilities> };

export type PaddleRecognizer = { model: RecognitionModel; characters: readonly string[] };

export type PaddleModelPaths = { modelPath: string; dictionaryPath: string };

export class PaddleDictionaryMismatchError extends Error {
  constructor(characterCount: number, classCount: number) {
    super(`The dictionary gives ${characterCount} classes but the model has ${classCount}.`);
    this.name = 'PaddleDictionaryMismatchError';
  }
}

/** Class 0 is CTC's blank; models trained with spaces add one last class for them. */
export const toModelCharacters = (dictionaryText: string, classCount: number): string[] => {
  const dictionaryCharacters = dictionaryText
    .split(LINE_BREAK_PATTERN)
    .filter((line) => line !== '');
  const characters = ['', ...dictionaryCharacters];
  if (classCount === characters.length + 1) {
    characters.push(SPACE_CHARACTER);
  }
  if (characters.length !== classCount) {
    throw new PaddleDictionaryMismatchError(characters.length, classCount);
  }
  return characters;
};

const toColour = (crop: Raster): Raster =>
  crop.channels === COLOUR_CHANNEL_COUNT
    ? crop
    : withMatScope((track) => {
        const colour = track(new cv.Mat());
        cv.cvtColor(toMat(crop, track), colour, cv.COLOR_GRAY2BGR);
        return fromMat(colour);
      });

const resizeToModelHeight = (crop: Raster): Raster =>
  withMatScope((track) => {
    const width = Math.ceil((MODEL_INPUT_HEIGHT_PX * crop.width) / crop.height);
    const resized = track(new cv.Mat());
    cv.resize(toMat(crop, track), resized, new cv.Size(width, MODEL_INPUT_HEIGHT_PX), 0, 0, cv.INTER_LINEAR);
    return fromMat(resized);
  });

const toModelRange = (value: number): number =>
  (value / MAX_PIXEL_VALUE - NORMALISATION_MEAN) / NORMALISATION_SPREAD;

/** Resized like PaddleOCR does; the padding on the right stays 0, as in training. */
export const toModelInput = (crop: Raster): ModelInput => {
  const resized = resizeToModelHeight(toColour(crop));
  const width = Math.max(resized.width, MIN_MODEL_INPUT_WIDTH_PX);
  const planeSize = MODEL_INPUT_HEIGHT_PX * width;
  const pixels = new Float32Array(COLOUR_CHANNEL_COUNT * planeSize);
  resized.data.forEach((value, index) => {
    const pixel = Math.floor(index / COLOUR_CHANNEL_COUNT);
    const channel = index % COLOUR_CHANNEL_COUNT;
    const row = Math.floor(pixel / resized.width);
    const column = pixel % resized.width;
    pixels[channel * planeSize + row * width + column] = toModelRange(value);
  });
  return { pixels, width };
};

type ClassChoice = { classIndex: number; probability: number };

const NO_CLASS_CHOSEN: ClassChoice = {
  classIndex: BLANK_CLASS_INDEX,
  probability: Number.NEGATIVE_INFINITY,
};

const findLikeliestClass = (stepProbabilities: Float32Array): ClassChoice => {
  let likeliest = NO_CLASS_CHOSEN;
  stepProbabilities.forEach((probability, classIndex) => {
    if (probability > likeliest.probability) {
      likeliest = { classIndex, probability };
    }
  });
  return likeliest;
};

const findLikeliestCandidate = (
  stepProbabilities: Float32Array,
  candidateClassIndices: readonly number[],
): ClassChoice => {
  let likeliest = NO_CLASS_CHOSEN;
  candidateClassIndices.forEach((classIndex) => {
    const probability = stepProbabilities[classIndex] ?? Number.NEGATIVE_INFINITY;
    if (probability > likeliest.probability) {
      likeliest = { classIndex, probability };
    }
  });
  return likeliest;
};

/** The blank, which stands for "no new character here", is always a candidate. */
const findCandidateClassIndices = (
  characters: readonly string[],
  allowedCharacters: AllowedCharacters,
): number[] =>
  characters.flatMap((character, classIndex) =>
    classIndex === BLANK_CLASS_INDEX || allowedCharacters.has(character) ? [classIndex] : [],
  );

const toStepChooser = (
  characters: readonly string[],
  allowedCharacters: AllowedCharacters | undefined,
): ((stepProbabilities: Float32Array) => ClassChoice) => {
  if (allowedCharacters === undefined) {
    return findLikeliestClass;
  }
  const candidateClassIndices = findCandidateClassIndices(characters, allowedCharacters);
  return (stepProbabilities) => findLikeliestCandidate(stepProbabilities, candidateClassIndices);
};

/**
 * Greedy CTC decoding: the likeliest class at each step, repeats merged and blanks dropped. The
 * confidence is the least certain character's, as for the vision models: one doubtful digit is enough.
 * With allowed characters, each step picks the likeliest of those or the blank. The confidence stays
 * the model's own probability, so a character it had to be steered to sends the value for review.
 */
export const decodeCharacters = (
  { values, stepCount, classCount }: ClassProbabilities,
  characters: readonly string[],
  { allowedCharacters }: ReadCropOptions = {},
): { text: string; confidence: number } => {
  const chooseClass = toStepChooser(characters, allowedCharacters);
  const kept: { character: string; probability: number }[] = [];
  let previousClassIndex = BLANK_CLASS_INDEX;
  for (let step = 0; step < stepCount; step += 1) {
    const stepStart = step * classCount;
    const { classIndex, probability } = chooseClass(values.subarray(stepStart, stepStart + classCount));
    if (classIndex !== BLANK_CLASS_INDEX && classIndex !== previousClassIndex) {
      kept.push({ character: characters[classIndex] ?? '', probability });
    }
    previousClassIndex = classIndex;
  }
  const text = kept
    .map(({ character }) => character)
    .join('')
    .trim();
  if (text === '') {
    return { text, confidence: UNREADABLE_CONFIDENCE };
  }
  return { text, confidence: Math.min(...kept.map(({ probability }) => probability)) };
};

type LineReading = { text: string; confidence: number };

/**
 * Lines read one at a time make one value, joined by spaces. The least certain line's confidence
 * stands for the value, so a line of writing read as nothing sends it for review.
 */
const joinLineReadings = (lineReadings: readonly LineReading[]): LineReading => {
  const text = lineReadings
    .map((lineReading) => lineReading.text)
    .filter((lineText) => lineText !== '')
    .join(SPACE_CHARACTER);
  if (text === '') {
    return { text, confidence: UNREADABLE_CONFIDENCE };
  }
  return { text, confidence: Math.min(...lineReadings.map(({ confidence }) => confidence)) };
};

/** The detection model's lines where it found any, or else the blank form's ruled lines. */
const chooseWritingLines = (
  crop: Raster,
  detected: DetectedWritingLines,
  ruledLineBands: readonly RowRange[],
): WritingLines => {
  const cropSize = { cropWidth: crop.width, cropHeight: crop.height };
  if (detected.lines.length > 0) {
    return { source: 'detection', ...cropSize, ...detected };
  }
  if (ruledLineBands.length > 0) {
    return {
      source: 'ruledLines',
      ...cropSize,
      textRegions: detected.textRegions,
      lines: [...ruledLineBands],
    };
  }
  return { source: 'none', ...cropSize, textRegions: detected.textRegions, lines: [] };
};

type PaddleRecognitionEngineOptions = PaddleModelPaths & {
  loadRecognizer: (paths: PaddleModelPaths) => Promise<PaddleRecognizer>;
  /** Finds the lines of writing in a crop; where it finds none, the blank form's ruled lines are used. */
  findWritingLines?: WritingLineFinder;
};

/**
 * Reads a cropped field with a PaddleOCR recognition model, run on this machine's CPU. The crop is
 * first cut to its writing: the model reads one line 48 px high, so the empty label area of a tall
 * field box would otherwise shrink the writing. For the same reason a field with several lines of
 * writing is read one line at a time: the lines the detection model finds, or else the blank form's
 * ruled lines.
 */
export const createPaddleRecognitionEngine = ({
  modelPath,
  dictionaryPath,
  loadRecognizer,
  findWritingLines = async () => NO_WRITING_LINES_FOUND,
}: PaddleRecognitionEngineOptions): CropReader => {
  const modelName = parse(modelPath).name;
  const getRecognizer = async (): Promise<PaddleRecognizer> => {
    try {
      return await loadRecognizer({ modelPath, dictionaryPath });
    } catch {
      throw new PaddleModelUnavailableError(modelPath);
    }
  };

  const read = async (crop: Raster, options: ReadCropOptions = {}): Promise<Reading> => {
    const startedAt = startTimer();
    const toReading = ({ text, confidence }: { text: string; confidence: number }): Reading => ({
      engine: PADDLE_ENGINE_NAME,
      model: modelName,
      text,
      confidence,
      durationMs: millisecondsSince(startedAt),
    });
    if (isEmptyRaster(crop)) {
      return toReading({ text: '', confidence: UNREADABLE_CONFIDENCE });
    }
    const { model, characters } = await getRecognizer();
    const readLine = async (line: Raster): Promise<LineReading> =>
      decodeCharacters(await model.classify(toModelInput(cropToWriting(line))), characters, options);
    const writingLines = chooseWritingLines(
      crop,
      await findWritingLines(crop),
      options.writingLineBands ?? [],
    );
    const lines = splitIntoWritingLines(crop, writingLines.lines);
    return {
      ...toReading(joinLineReadings(await Promise.all(lines.map(readLine)))),
      writingLines,
    };
  };

  return { name: PADDLE_ENGINE_NAME, read };
};
