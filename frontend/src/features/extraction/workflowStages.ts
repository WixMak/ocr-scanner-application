import { EXTRACTION_STEPS, type ExtractionProgressEvent } from '../../api/schemas';

/** Every stage a scan goes through, as shown in the step bar: the server's steps between upload and done. */
export const WORKFLOW_STAGES = ['uploading', ...EXTRACTION_STEPS, 'done'] as const;

export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export type StageState = 'finished' | 'current' | 'failed' | 'waiting';

/** Uploading lasts until the server reports its first step; the stream ends with done. */
export const stageAfterEvent = (stage: WorkflowStage, event: ExtractionProgressEvent): WorkflowStage => {
  if (event.kind === 'step') {
    return event.step;
  }
  if (event.kind === 'finished') {
    return 'done';
  }
  return stage;
};

export const stageNumber = (stage: WorkflowStage): number => WORKFLOW_STAGES.indexOf(stage) + 1;

/** Done counts as finished, since nothing more happens after it. */
export const stateOfStage = (
  stage: WorkflowStage,
  { currentStage, hasFailed }: { currentStage: WorkflowStage; hasFailed: boolean },
): StageState => {
  const position = WORKFLOW_STAGES.indexOf(stage);
  const currentPosition = WORKFLOW_STAGES.indexOf(currentStage);
  if (position < currentPosition || (stage === 'done' && currentStage === 'done')) {
    return 'finished';
  }
  if (position > currentPosition) {
    return 'waiting';
  }
  return hasFailed ? 'failed' : 'current';
};

export type FieldCount = { read: number; total: number };

/**
 * How far through the whole scan the work is, from 0 to 1. Each stage before done is an equal
 * share; reading fields fills its share as fields are read.
 */
export const workflowFraction = (stage: WorkflowStage, fieldCount: FieldCount | null): number => {
  const stageShare = 1 / (WORKFLOW_STAGES.length - 1);
  const stagesBefore = WORKFLOW_STAGES.indexOf(stage);
  const isReadingWithFields = stage === 'readingFields' && fieldCount !== null && fieldCount.total > 0;
  const readShare = isReadingWithFields ? fieldCount.read / fieldCount.total : 0;
  return Math.min((stagesBefore + readShare) * stageShare, 1);
};
