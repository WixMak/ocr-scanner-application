import type { EngineReading, ExtractedField, FieldStatus, FieldType } from '../shared/schemas.js';
import {
  countEditDistance,
  describeReadBy,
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
  readings?: EngineReading[];
};

const makeReadField = ({
  value,
  fieldType = 'text',
  status = 'confirmed',
  readDurationMs = 400,
  readings = [],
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
  readings,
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

  it('keeps which engines read the value', () => {
    const readings = [{ engine: 'paddle', model: 'PP-OCRv6_medium_rec', text: '024', confidence: 0.9 }];

    const score = scoreFieldReading(makeReadField({ value: '024', readings }), '024');

    expect(score.readings).toEqual(readings);
  });
});

describe('describeReadBy', () => {
  const OMLX_READING = {
    engine: 'omlx-comb',
    model: 'paddleocr-vl-empf-2026-12-07.1',
    text: '0234',
    confidence: 0.98,
  };
  const PADDLE_READING = { engine: 'paddle', model: 'PP-OCRv6_medium_rec', text: '0234', confidence: 0.9 };

  it('names the engine and model that read the value', () => {
    expect(describeReadBy([OMLX_READING])).toBe(
      'read by omlx-comb (paddleocr-vl-empf-2026-12-07.1)',
    );
  });

  it('says which engine did not answer when the value fell back', () => {
    expect(describeReadBy([{ ...PADDLE_READING, fellBackFrom: 'omlx-comb' }])).toBe(
      'read by paddle (PP-OCRv6_medium_rec) after omlx-comb did not answer',
    );
  });

  it('lists every engine that read the value', () => {
    expect(describeReadBy([OMLX_READING, PADDLE_READING])).toBe(
      'read by omlx-comb (paddleocr-vl-empf-2026-12-07.1), paddle (PP-OCRv6_medium_rec)',
    );
  });

  it('says a value nobody read was not read', () => {
    expect(describeReadBy([])).toBe('not read');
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
