import { alignmentTaskSchema } from '../../imaging/fieldAlignmentMessages.js';

/** A task for an area starting at this x makes the crashing test worker crash. */
export const CRASHING_AREA_X = 999;

export const isCrashingTask = (message: unknown): boolean =>
  alignmentTaskSchema.safeParse(message).data?.area.x === CRASHING_AREA_X;
