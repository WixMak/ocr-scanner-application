import { z } from 'zod';
import { BoxClassifierUnavailableError } from '../errors.js';
import { toBoxClassifierInput } from '../imaging/boxClassifierInput.js';
import type { Raster } from '../imaging/raster.js';
import type { BoundingBox } from '../schemas.js';

export const BOX_STATES = ['empty', 'normal', 'struck', 'slash'] as const;
export const BOX_SCRIPTS = ['digits', 'english', 'chinese', 'mixed'] as const;
export const TICK_STATES = ['empty', 'ticked', 'cancelled'] as const;

export type BoxState = (typeof BOX_STATES)[number];
export type BoxScript = (typeof BOX_SCRIPTS)[number];
export type TickState = (typeof TICK_STATES)[number];
/** A script one reader handles on its own; mixed writing has none. */
export type ReaderScript = Exclude<BoxScript, 'mixed'>;

export type HeadResult<Label extends string> = { label: Label; confidence: number };

/**
 * What to do with a written field, from what the box classifier saw in it:
 * - read: a plain value, in the script given when the classifier is sure of it;
 * - blank: nothing written, only stray marks;
 * - slash: a line or cross through the box, usually "not applicable";
 * - struck: a value crossed out, usually with a correction beside it;
 * - unsure: the classifier is not sure enough, so a person checks whatever is read.
 */
export type WrittenBoxVerdict =
  | { action: 'read'; script: ReaderScript | undefined }
  | { action: 'blank' | 'slash' | 'struck' | 'unsure' };

/** A tick box the classifier is not sure of, or one ticked and scribbled over, needs a person. */
export type TickVerdict = 'ticked' | 'empty' | 'review';

export type BoxClassifier = {
  classifyWrittenBox: (page: Raster, box: BoundingBox) => Promise<WrittenBoxVerdict>;
  classifyTickBox: (page: Raster, box: BoundingBox) => Promise<TickVerdict>;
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

const thresholdsSchema = z.object({
  empty: z.number(),
  slash: z.number(),
  normal: z.number(),
  script: z.number(),
  ticked: z.number(),
  tickEmpty: z.number(),
});

export type BoxClassifierThresholds = z.infer<typeof thresholdsSchema>;

// Only a sure "normal" is read without review: a struck or slashed box read as a plain value
// would be filled in wrongly with nobody checking it. A model's own thresholds override these.
const DEFAULT_THRESHOLDS: BoxClassifierThresholds = {
  empty: 0.9,
  slash: 0.8,
  normal: 0.9,
  script: 0.9,
  ticked: 0.9,
  tickEmpty: 0.9,
};

/** box-classifier.json, as box-classifier's training writes it. */
export const boxClassifierMetadataSchema = z.object({
  heads: z.object({
    state: createHeadSchema(BOX_STATES),
    script: createHeadSchema(BOX_SCRIPTS),
    tick: createHeadSchema(TICK_STATES),
  }),
  thresholds: thresholdsSchema.partial().default({}),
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

export const decideWrittenBox = (
  state: HeadResult<BoxState>,
  script: HeadResult<BoxScript>,
  thresholds: BoxClassifierThresholds,
): WrittenBoxVerdict => {
  if (state.label === 'struck') {
    return { action: 'struck' };
  }
  if (state.label === 'empty' && state.confidence >= thresholds.empty) {
    return { action: 'blank' };
  }
  if (state.label === 'slash' && state.confidence >= thresholds.slash) {
    return { action: 'slash' };
  }
  if (state.label === 'normal' && state.confidence >= thresholds.normal) {
    return { action: 'read', script: routeScript(script, thresholds) };
  }
  return { action: 'unsure' };
};

const routeScript = (
  script: HeadResult<BoxScript>,
  thresholds: BoxClassifierThresholds,
): ReaderScript | undefined => {
  if (script.label === 'mixed' || script.confidence < thresholds.script) {
    return undefined;
  }
  return script.label;
};

export const decideTick = (
  tick: HeadResult<TickState>,
  thresholds: BoxClassifierThresholds,
): TickVerdict => {
  if (tick.label === 'ticked' && tick.confidence >= thresholds.ticked) {
    return 'ticked';
  }
  if (tick.label === 'empty' && tick.confidence >= thresholds.tickEmpty) {
    return 'empty';
  }
  return 'review';
};

type BoxClassifierOptions = {
  modelDir: string;
  loadModel: (modelDir: string) => Promise<BoxClassifierModel>;
};

/**
 * Looks at a field box on a page lined up with its blank form, before any reader does: whether
 * something is written, crossed out or slashed through, in which script, and whether a tick box
 * is ticked. About a millisecond per box on the CPU.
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
    const scores = await scoreHeads(toBoxClassifierInput(page, box));
    const thresholds = { ...DEFAULT_THRESHOLDS, ...metadata.thresholds };
    return { heads: metadata.heads, scores, thresholds };
  };

  return {
    classifyWrittenBox: async (page, box) => {
      const { heads, scores, thresholds } = await scoreBox(page, box);
      return decideWrittenBox(
        toHeadResult(heads.state.classes, scores.state, heads.state.temperature),
        toHeadResult(heads.script.classes, scores.script, heads.script.temperature),
        thresholds,
      );
    },
    classifyTickBox: async (page, box) => {
      const { heads, scores, thresholds } = await scoreBox(page, box);
      return decideTick(
        toHeadResult(heads.tick.classes, scores.tick, heads.tick.temperature),
        thresholds,
      );
    },
  };
};
