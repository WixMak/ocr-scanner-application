import { z } from 'zod';
import { BoxClassifierUnavailableError } from '../shared/errors.js';
import { toBoxClassifierInput } from './boxClassifierInput.js';
import type { Raster } from '../shared/raster.js';
import {
  BOX_SCRIPTS,
  BOX_STATES,
  TICK_STATES,
  type BoundingBox,
  type BoxCheck,
  type HeadResult,
  type TickState,
} from '../shared/schemas.js';

export type WrittenBoxCheck = Extract<BoxCheck, { kind: 'written' }>;

export type BoxClassifier = {
  checkWrittenBox: (page: Raster, box: BoundingBox) => Promise<WrittenBoxCheck>;
  checkTickBox: (page: Raster, box: BoundingBox) => Promise<HeadResult<TickState>>;
};

const createHeadSchema = <Labels extends readonly [string, ...string[]]>(labels: Labels) =>
  z.object({
    classes: z
      .array(z.enum(labels))
      .refine(
        (classes) => classes.length === labels.length && new Set(classes).size === labels.length,
        `Expected each of ${labels.join(', ')} once`,
      ),
    temperature: z.number().positive().default(1),
  });

/** box-classifier.json, as box-classifier's training writes it. */
export const boxClassifierMetadataSchema = z.object({
  heads: z.object({
    state: createHeadSchema(BOX_STATES),
    script: createHeadSchema(BOX_SCRIPTS),
    tick: createHeadSchema(TICK_STATES),
  }),
});

export type BoxClassifierMetadata = z.infer<typeof boxClassifierMetadataSchema>;

/** The model's raw scores for one box, one list per head, in the order of the head's classes. */
export type HeadScores = { state: Float32Array; script: Float32Array; tick: Float32Array };

export type BoxClassifierModel = {
  metadata: BoxClassifierMetadata;
  scoreHeads: (input: Float32Array) => Promise<HeadScores>;
};

/** The likeliest class, with its probability calibrated by the head's temperature. */
export const toHeadResult = <Label extends string>(
  classes: readonly Label[],
  scores: Float32Array,
  temperature: number,
): HeadResult<Label> => {
  const scaled = Array.from(scores, (score) => score / temperature);
  const highest = Math.max(...scaled);
  const weights = scaled.map((score) => Math.exp(score - highest));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const likeliestIndex = scaled.indexOf(highest);
  const label = classes[likeliestIndex];
  if (label === undefined) {
    throw new RangeError(`The model gave ${scores.length} scores for ${classes.length} classes.`);
  }
  return { label, confidence: (weights[likeliestIndex] ?? 0) / total };
};

type BoxClassifierOptions = {
  modelDir: string;
  loadModel: (modelDir: string) => Promise<BoxClassifierModel>;
};

/**
 * Looks at a field box on a page lined up with its blank form: whether something is written,
 * crossed out or slashed through, in which script, and whether a tick box is ticked. About a
 * millisecond per box on the CPU.
 */
export const createBoxClassifier = ({ modelDir, loadModel }: BoxClassifierOptions): BoxClassifier => {
  const getModel = async (): Promise<BoxClassifierModel> => {
    try {
      return await loadModel(modelDir);
    } catch {
      throw new BoxClassifierUnavailableError(modelDir);
    }
  };

  const scoreBox = async (page: Raster, box: BoundingBox) => {
    const { metadata, scoreHeads } = await getModel();
    return { heads: metadata.heads, scores: await scoreHeads(toBoxClassifierInput(page, box)) };
  };

  return {
    checkWrittenBox: async (page, box) => {
      const { heads, scores } = await scoreBox(page, box);
      return {
        kind: 'written',
        state: toHeadResult(heads.state.classes, scores.state, heads.state.temperature),
        script: toHeadResult(heads.script.classes, scores.script, heads.script.temperature),
      };
    },
    checkTickBox: async (page, box) => {
      const { heads, scores } = await scoreBox(page, box);
      return toHeadResult(heads.tick.classes, scores.tick, heads.tick.temperature);
    },
  };
};
