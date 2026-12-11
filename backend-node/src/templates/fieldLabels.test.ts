import { PaddleModelUnavailableError } from '../shared/errors.js';
import type { CropReader, Reading } from '../reading/types.js';
import type { BoundingBox } from '../shared/schemas.js';
import { whitePage } from '../test/forms.js';
import { createDetectedSlot, type DetectedOption } from './fieldDetection.js';
import { readFieldLabels } from './fieldLabels.js';

const LABEL_BOX: BoundingBox = { x: 100, y: 200, width: 200, height: 40 };
const ANSWER_BOX: BoundingBox = { x: 320, y: 200, width: 600, height: 40 };
const QUESTION_BOX: BoundingBox = { x: 100, y: 400, width: 300, height: 40 };
const PERSONAL_TEXT_BOX: BoundingBox = { x: 150, y: 460, width: 150, height: 30 };
const JOINT_TEXT_BOX: BoundingBox = { x: 450, y: 460, width: 150, height: 30 };

type RecordingReader = CropReader & { callCount: number };

/** Answers each call with the next text, in the order the labels are read. */
const createReader = (texts: readonly string[]): RecordingReader => {
  const reader: RecordingReader = {
    name: 'fake-printed-text',
    callCount: 0,
    read: async (): Promise<Reading> => {
      const text = texts[reader.callCount] ?? '';
      reader.callCount += 1;
      return { engine: reader.name, model: 'fake-model', text, confidence: 1, durationMs: 0 };
    },
  };
  return reader;
};

const createFailingReader = (error: Error): CropReader => ({
  name: 'failing-printed-text',
  read: async () => {
    throw error;
  },
});

const textSlot = (labelBox: BoundingBox | null = LABEL_BOX, label = '') =>
  createDetectedSlot(label, ANSWER_BOX, { labelBox });

const tickBox = (x: number, labelBox: BoundingBox): DetectedOption => ({
  label: '',
  box: { x, y: 460, width: 30, height: 30 },
  labelBox,
});

const choiceSlot = () =>
  createDetectedSlot(
    '',
    { x: 100, y: 460, width: 500, height: 30 },
    {
      fieldType: 'choice',
      labelBox: QUESTION_BOX,
      options: [tickBox(110, PERSONAL_TEXT_BOX), tickBox(410, JOINT_TEXT_BOX)],
    },
  );

describe('readFieldLabels', () => {
  it('names a field after its printed label, without the colon or answer line', async () => {
    const [slot] = await readFieldLabels(
      whitePage(),
      [textSlot()],
      createReader(['姓名\nFull Name: ______']),
    );

    expect(slot?.label).toBe('姓名 Full Name');
  });

  it('names a choice after its question and each option after the text beside its tick box', async () => {
    const reader = createReader(['Personal 個人', 'Joint 聯名', 'Bank Account Type 銀行帳戶類別']);

    const [slot] = await readFieldLabels(whitePage(), [choiceSlot()], reader);

    expect(slot?.label).toBe('Bank Account Type 銀行帳戶類別');
    expect(slot?.options.map((option) => option.label)).toEqual(['Personal 個人', 'Joint 聯名']);
  });

  it('reads a label shared by several fields only once', async () => {
    const reader = createReader(['Fund Name']);

    const slots = await readFieldLabels(whitePage(), [textSlot(), textSlot()], reader);

    expect(slots.map((slot) => slot.label)).toEqual(['Fund Name', 'Fund Name']);
    expect(reader.callCount).toBe(1);
  });

  it('keeps the label it has when there is no label box or nothing could be read', async () => {
    const reader = createReader(['']);

    const slots = await readFieldLabels(
      whitePage(),
      [textSlot(null, 'Name'), textSlot(LABEL_BOX, 'Address')],
      reader,
    );

    expect(slots.map((slot) => slot.label)).toEqual(['Name', 'Address']);
    expect(reader.callCount).toBe(1);
  });

  it('leaves every field unnamed when the model is not available', async () => {
    const slots = [textSlot(), choiceSlot()];
    const reader = createFailingReader(new PaddleModelUnavailableError('/models/rec.onnx'));

    expect(await readFieldLabels(whitePage(), slots, reader)).toEqual(slots);
  });

  it('passes on any other reading error', async () => {
    const reader = createFailingReader(new Error('Unreadable crop'));

    await expect(readFieldLabels(whitePage(), [textSlot()], reader)).rejects.toThrow(
      'Unreadable crop',
    );
  });
});
