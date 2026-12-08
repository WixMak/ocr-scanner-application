import { extractionResult, toFieldEvent, toStartedEvent } from '../../test/fixtures';
import {
  stageAfterEvent,
  stageNumber,
  stateOfStage,
  workflowFraction,
  type WorkflowStage,
} from './workflowStages';

describe('stageAfterEvent', () => {
  it('moves to each step the server reports, and to done when it finishes', () => {
    expect(stageAfterEvent('uploading', { kind: 'step', step: 'straightening' })).toBe('straightening');
    expect(stageAfterEvent('readingFields', { kind: 'finished', durationMs: 10 })).toBe('done');
  });

  it('stays at the stage it is at for the pages and fields', () => {
    const [nameField] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Fixture field not found');
    }

    expect(stageAfterEvent('liningUp', toStartedEvent(extractionResult))).toBe('liningUp');
    expect(stageAfterEvent('readingFields', toFieldEvent(nameField))).toBe('readingFields');
  });
});

describe('stageNumber', () => {
  it('counts stages from one, upload first', () => {
    expect(stageNumber('uploading')).toBe(1);
    expect(stageNumber('done')).toBe(7);
  });
});

describe('stateOfStage', () => {
  const statesAt = (currentStage: WorkflowStage, hasFailed = false) =>
    (['straightening', 'matchingPages', 'liningUp'] as const).map((stage) =>
      stateOfStage(stage, { currentStage, hasFailed }),
    );

  it('marks stages before the current one finished and those after it waiting', () => {
    expect(statesAt('matchingPages')).toEqual(['finished', 'current', 'waiting']);
  });

  it('marks the current stage as failed when the work stopped there', () => {
    expect(statesAt('matchingPages', true)).toEqual(['finished', 'failed', 'waiting']);
  });

  it('marks done as finished once the work is done', () => {
    expect(stateOfStage('done', { currentStage: 'done', hasFailed: false })).toBe('finished');
  });
});

describe('workflowFraction', () => {
  it('gives each stage before done an equal share', () => {
    expect(workflowFraction('uploading', null)).toBe(0);
    expect(workflowFraction('liningUp', null)).toBeCloseTo(3 / 6);
    expect(workflowFraction('done', null)).toBe(1);
  });

  it('fills the reading share as fields are read', () => {
    expect(workflowFraction('readingFields', { read: 1, total: 2 })).toBeCloseTo(5.5 / 6);
  });

  it('counts no reading progress when there is nothing to read', () => {
    expect(workflowFraction('readingFields', { read: 0, total: 0 })).toBeCloseTo(5 / 6);
    expect(workflowFraction('readingFields', null)).toBeCloseTo(5 / 6);
  });
});
