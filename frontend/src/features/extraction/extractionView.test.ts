import {
  extractionResult,
  toExtractionEvents,
  toFieldEvent,
  toFinishedProgress,
  toStartedEvent,
} from '../../test/fixtures';
import type { ExtractionProgressEvent } from '../../api/schemas';
import {
  applyExtractionEvent,
  buildExtractionJson,
  countByStatus,
  countFieldsRead,
  isReadFieldView,
  toFieldViews,
  type ExtractionProgress,
} from './extractionView';

const finishedProgress = toFinishedProgress(extractionResult);

const applyEvents = (events: ExtractionProgressEvent[]): ExtractionProgress | null =>
  events.reduce<ExtractionProgress | null>(applyExtractionEvent, null);

describe('extractionView', () => {
  it('uses original values and statuses when nothing is edited', () => {
    const views = toFieldViews(finishedProgress, {}).filter(isReadFieldView);

    expect(views.map((view) => [view.displayValue, view.displayStatus])).toEqual([
      ['陈大文', 'confirmed'],
      ['9123 4567', 'review'],
      ['', 'empty'],
    ]);
  });

  it('marks changed values as edited but ignores edits that match the original', () => {
    const views = toFieldViews(finishedProgress, {
      'field-phone': '9123 4568',
      'field-name': '陈大文',
    });

    expect(views[0]?.displayStatus).toBe('confirmed');
    expect(views[1]).toMatchObject({ displayValue: '9123 4568', displayStatus: 'edited' });
  });

  it('shows fields not read yet as being read, in template order', () => {
    const [nameField, phoneField] = extractionResult.fields;
    if (!nameField || !phoneField) {
      throw new Error('Fixture fields not found');
    }
    const progress = applyEvents([toStartedEvent(extractionResult), toFieldEvent(phoneField)]);
    if (progress === null) {
      throw new Error('Extraction did not start');
    }

    const views = toFieldViews(progress, {});

    expect(views.map((view) => [view.key, view.displayStatus])).toEqual([
      ['full_name', 'reading'],
      ['phone', 'review'],
      ['signed_date', 'reading'],
    ]);
    expect(views[0]).not.toHaveProperty('displayValue');
    expect(progress.durationMs).toBeNull();
  });

  it('builds the whole result from the stream, with the total time at the end', () => {
    expect(applyEvents(toExtractionEvents(extractionResult))).toEqual(finishedProgress);
  });

  it('ignores events that arrive before the stream has started', () => {
    const [nameField] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Fixture field not found');
    }

    expect(applyEvents([toFieldEvent(nameField)])).toBeNull();
  });

  it('leaves the fields as they are for each step of the work', () => {
    const started = applyEvents([toStartedEvent(extractionResult)]);

    expect(applyExtractionEvent(started, { kind: 'step', step: 'readingFields' })).toBe(started);
  });

  it('counts the fields read so far, once the server says which there are', () => {
    const [nameField] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Fixture field not found');
    }

    expect(countFieldsRead(null)).toBeNull();
    expect(countFieldsRead(applyEvents([toStartedEvent(extractionResult), toFieldEvent(nameField)]))).toEqual({
      read: 1,
      total: 3,
    });
  });

  it('builds JSON with values keyed by field key and per-field status', () => {
    const views = toFieldViews(finishedProgress, { 'field-signed': '2026-11-20' }).filter(isReadFieldView);

    const json = buildExtractionJson(
      { templateId: extractionResult.templateId, templateName: extractionResult.templateName, durationMs: 8150 },
      views,
    );

    expect(json.values).toEqual({
      full_name: '陈大文',
      phone: '9123 4567',
      signed_date: '2026-11-20',
    });
    expect(json.fields[2]).toEqual({
      key: 'signed_date',
      label: '',
      value: '2026-11-20',
      status: 'edited',
      formatProblem: null,
      confidence: 1,
      readDurationMs: 0,
    });
    expect(json.durationMs).toBe(8150);
  });

  it('counts fields by status', () => {
    expect(countByStatus(extractionResult.fields)).toEqual({ confirmed: 1, review: 1, empty: 1 });
  });
});
