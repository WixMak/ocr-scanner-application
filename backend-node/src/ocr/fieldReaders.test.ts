import { createRaster } from '../imaging/raster.js';
import { createFakeCropReader } from '../test/fakes.js';
import { createSingleEngineFieldReader } from './fieldReaders.js';
import { stripFillCharacters } from './textNormalisation.js';

const CROP = createRaster(120, 40, 3, 255);
const THRESHOLD = 0.85;

describe('createSingleEngineFieldReader', () => {
  const readOnce = (text: string, confidence: number) => {
    const engine = createFakeCropReader({ name: 'paddle', text, confidence });
    const reader = createSingleEngineFieldReader({ engine, confidenceThreshold: THRESHOLD });
    return { engine, reading: reader.readField(CROP, 'number') };
  };

  it('confirms a confident value read by the one engine', async () => {
    const { engine, reading } = readOnce('024', 0.92);

    expect(await reading).toEqual({
      value: '024',
      confidence: 0.92,
      status: 'confirmed',
      readings: [{ engine: 'paddle', text: '024', confidence: 0.92, durationMs: 0 }],
    });
    expect(engine.callCount).toBe(1);
  });

  it('tells the engine which characters the field type and format allow', async () => {
    const engine = createFakeCropReader({ name: 'paddle', text: '024', confidence: 0.92 });
    const reader = createSingleEngineFieldReader({ engine, confidenceThreshold: THRESHOLD });

    await reader.readField(CROP, 'text', { format: { kind: 'digits' } });
    await reader.readField(CROP, 'text');

    const [digitsField, freeTextField] = engine.readOptions;
    expect([...(digitsField?.allowedCharacters ?? [])].sort().join('')).toBe(' 0123456789');
    expect(freeTextField?.allowedCharacters).toBeUndefined();
  });

  it.each([
    ['an unsure value', '024', 0.4],
    ['an empty value', '', 0.99],
  ])('sends %s for review', async (_, text, confidence) => {
    expect(await readOnce(text, confidence).reading).toMatchObject({ value: text, status: 'review' });
  });
});

describe('stripFillCharacters', () => {
  it('removes the answer lines around a label', () => {
    expect(stripFillCharacters('  Name:_______ ')).toBe('Name:');
  });

  it('removes full-width fill characters', () => {
    expect(stripFillCharacters('＿＿電話．．')).toBe('電話');
  });
});
