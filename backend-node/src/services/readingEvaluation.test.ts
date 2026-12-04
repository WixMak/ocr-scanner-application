import type { ExtractedField, FieldStatus, FieldType } from '../schemas.js';
import {
  countEditDistance,
  normaliseForComparison,
  scoreFieldReading,
  summariseReadings,
  summariseReadingsByFieldType,
} from './readingEvaluation.js';

type ReadFieldOptions = {
  value: string;
  fieldType?: FieldType;
  status?: FieldStatus;
  readDurationMs?: number;
};

const makeReadField = ({
  value,
  fieldType = 'text',
  status = 'confirmed',
  readDurationMs = 400,
}: ReadFieldOptions): ExtractedField => ({
  fieldId: 'bank-no',
  key: 'bankNo',
  label: 'Bank No.',
  fieldType,
  pageIndex: 0,
  box: { x: 10, y: 20, width: 300, height: 60 },
  cropImageDataUrl: 'data:image/jpeg;base64,',
  value,
  confidence: 0.9,
  status,
  readings: [],
  readDurationMs,
});

describe('normaliseForComparison', () => {
  it('joins lines and repeated spaces into single spaces', () => {
    expect(normaliseForComparison('  CHAN TAI MAN\n陳大文   ')).toBe('CHAN TAI MAN 陳大文');
  });

  it('turns full-width letters and digits into plain ones', () => {
    expect(normaliseForComparison('Ｎ３６９９（３）')).toBe('N3699(3)');
  });
});

describe('countEditDistance', () => {
  it.each([
    ['024', '024', 0],
    ['024', '074', 1],
    ['93742603', '93+42603', 1],
    ['01', '6 1', 2],
    ['', 'abc', 3],
    ['abc', '', 3],
    ['電訊盈科集團', '電訊商科集團', 1],
  ])('turns %j into %j in %i edits', (source, target, expected) => {
    expect(countEditDistance(source, target)).toBe(expected);
  });
});

describe('scoreFieldReading', () => {
  it('counts a value matching after normalising as exact', () => {
    const score = scoreFieldReading(makeReadField({ value: 'CHAN TAI MAN\n陳大文' }), 'CHAN TAI MAN 陳大文');

    expect(score).toMatchObject({ isExact: true, characterErrors: 0, isConfirmedWrong: false });
  });

  it('flags a wrong value marked confirmed, because nobody would check it', () => {
    const score = scoreFieldReading(makeReadField({ value: '19/11/2020' }), '19/11/2026');

    expect(score).toMatchObject({
      isExact: false,
      characterErrors: 1,
      expectedLength: 10,
      isConfirmedWrong: true,
    });
  });

  it('does not flag a wrong value sent for review', () => {
    const score = scoreFieldReading(makeReadField({ value: '6 1', status: 'review' }), '01');

    expect(score.isConfirmedWrong).toBe(false);
  });

  it('counts a blank field read as blank as exact', () => {
    const score = scoreFieldReading(makeReadField({ value: '', status: 'empty' }), '');

    expect(score).toMatchObject({ isExact: true, expectedLength: 0 });
  });
});

describe('summariseReadings', () => {
  it('reports exact rate, character error rate, confirmed-wrong count and read time', () => {
    const scores = [
      scoreFieldReading(makeReadField({ value: '024', readDurationMs: 300 }), '024'),
      scoreFieldReading(makeReadField({ value: '074', readDurationMs: 500 }), '024'),
      scoreFieldReading(makeReadField({ value: '', status: 'review', readDurationMs: 400 }), '1234'),
    ];

    expect(summariseReadings(scores)).toEqual({
      fieldCount: 3,
      exactCount: 1,
      exactRate: 1 / 3,
      characterErrorRate: 5 / 10,
      confirmedWrongCount: 1,
      totalReadDurationMs: 1200,
      meanReadDurationMs: 400,
    });
  });

  it('reports zero rates when there is nothing to score', () => {
    expect(summariseReadings([])).toMatchObject({
      fieldCount: 0,
      exactRate: 0,
      characterErrorRate: 0,
      meanReadDurationMs: 0,
    });
  });
});

describe('summariseReadingsByFieldType', () => {
  it('summarises each field type separately, in the order the types first appear', () => {
    const scores = [
      scoreFieldReading(makeReadField({ value: 'LAM', fieldType: 'text' }), 'LAM'),
      scoreFieldReading(makeReadField({ value: '19/11/2020', fieldType: 'date' }), '19/11/2026'),
      scoreFieldReading(makeReadField({ value: 'YING', fieldType: 'text' }), 'YING'),
    ];

    const summaries = summariseReadingsByFieldType(scores);

    expect([...summaries.keys()]).toEqual(['text', 'date']);
    expect(summaries.get('text')).toMatchObject({ fieldCount: 2, exactCount: 2 });
    expect(summaries.get('date')).toMatchObject({ fieldCount: 1, exactCount: 0 });
  });
});
