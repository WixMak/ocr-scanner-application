import type { BoundingBox, TemplateField } from '../shared/schemas.js';
import { intersectionOverUnion, scoreDetection } from './evaluation.js';

const NAME_BOX: BoundingBox = { x: 300, y: 200, width: 800, height: 60 };
const SIGNATURE_BOX: BoundingBox = { x: 100, y: 900, width: 800, height: 300 };
const SIGNATURE_LABEL_STRIP: BoundingBox = { x: 100, y: 860, width: 800, height: 40 };
const TICK_BOX_SIZE = 30;
const TICK_BOX_GAP = 200;

const makeSavedField = (
  key: string,
  box: BoundingBox,
  { pageIndex = 0, optionCount = 0 } = {},
): TemplateField => {
  const options = Array.from({ length: optionCount }, (_unused, index) => ({
    id: `${key}-${index}`,
    label: `Option ${index}`,
    box: { x: box.x + index * TICK_BOX_GAP, y: box.y, width: TICK_BOX_SIZE, height: TICK_BOX_SIZE },
  }));
  return {
    id: key,
    key,
    label: key,
    fieldType: options.length > 0 ? 'choice' : 'text',
    pageIndex,
    box,
    options,
  };
};

describe('scoreDetection', () => {
  it('counts matched, missed and made-up fields', () => {
    const savedName = makeSavedField('name', NAME_BOX);
    const savedSignature = makeSavedField('signature', SIGNATURE_BOX, { pageIndex: 1 });
    const foundName = makeSavedField('name', { ...NAME_BOX, x: 310 });
    const signatureOnWrongPage = makeSavedField('signature', SIGNATURE_BOX);

    const score = scoreDetection('Form', {
      expected: [savedName, savedSignature],
      detected: [foundName, signatureOnWrongPage],
    });

    expect(score.matches).toEqual([{ expected: savedName, detected: foundName }]);
    expect(score.missed).toEqual([savedSignature]);
    expect(score.madeUp).toEqual([signatureOnWrongPage]);
    expect([score.recall, score.precision]).toEqual([0.5, 0.5]);
  });

  it('does not count a strip beside a big box as finding it', () => {
    const score = scoreDetection('Form', {
      expected: [makeSavedField('signature', SIGNATURE_BOX)],
      detected: [makeSavedField('signature', SIGNATURE_LABEL_STRIP)],
    });

    expect(score.matches).toEqual([]);
    expect(intersectionOverUnion(SIGNATURE_BOX, SIGNATURE_LABEL_STRIP)).toBe(0);
  });

  it('matches each saved field once, with its closest detected field', () => {
    const savedName = makeSavedField('name', NAME_BOX);
    const closeMatch = makeSavedField('close', { ...NAME_BOX, width: 790 });
    const roughMatch = makeSavedField('rough', { ...NAME_BOX, width: 600 });

    const score = scoreDetection('Form', {
      expected: [savedName],
      detected: [roughMatch, closeMatch],
    });

    expect(score.matches.map((match) => match.detected)).toEqual([closeMatch]);
    expect(score.madeUp).toEqual([roughMatch]);
  });

  it('calls a choice found with a different number of options the wrong kind', () => {
    const savedTitle = makeSavedField('title', NAME_BOX, { optionCount: 3 });
    const foundTitle = makeSavedField('title', NAME_BOX, { optionCount: 2 });
    const savedName = makeSavedField('name', SIGNATURE_BOX);

    const score = scoreDetection('Form', {
      expected: [savedTitle, savedName],
      detected: [foundTitle, savedName],
    });

    expect(score.matches).toHaveLength(2);
    expect(score.differentKind.map((match) => match.expected)).toEqual([savedTitle]);
  });

  it('scores a template without fields as zero', () => {
    const score = scoreDetection('Empty', { expected: [], detected: [] });

    expect([score.expectedCount, score.detectedCount]).toEqual([0, 0]);
    expect([score.recall, score.precision]).toEqual([0, 0]);
  });
});
