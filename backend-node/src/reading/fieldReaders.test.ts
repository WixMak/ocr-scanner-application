import { CombModelUnavailableError } from '../shared/errors.js';
import { createRaster } from '../shared/raster.js';
import { createFakeCropReader } from '../test/fakes.js';
import { dateWindowFormat, digitsFormat } from '../test/formats.js';
import { createCombRoutedFieldReader, createSingleEngineFieldReader } from './fieldReaders.js';
import { stripFillCharacters } from './textNormalisation.js';
import type { CropReader } from './types.js';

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
      readings: [
        { engine: 'paddle', model: 'paddle-model', text: '024', confidence: 0.92, durationMs: 0 },
      ],
    });
    expect(engine.callCount).toBe(1);
  });

  it('tells the engine which characters the field type and format allow', async () => {
    const engine = createFakeCropReader({ name: 'paddle', text: '024', confidence: 0.92 });
    const reader = createSingleEngineFieldReader({ engine, confidenceThreshold: THRESHOLD });

    await reader.readField(CROP, 'text', { format: digitsFormat() });
    await reader.readField(CROP, 'text');

    const [digitsField, freeTextField] = engine.readOptions;
    expect([...(digitsField?.allowedCharacters ?? [])].sort().join('')).toBe(' 0123456789');
    expect(freeTextField?.allowedCharacters).toBeUndefined();
  });

  it('tells the engine which rows of the crop hold each line of writing', async () => {
    const engine = createFakeCropReader({ name: 'paddle', text: 'Chan', confidence: 0.92 });
    const reader = createSingleEngineFieldReader({ engine, confidenceThreshold: THRESHOLD });
    const writingLineBands = [
      { top: 0, bottom: 20 },
      { top: 20, bottom: 40 },
    ];

    await reader.readField(CROP, 'text', { writingLineBands });

    expect(engine.readOptions[0]?.writingLineBands).toEqual(writingLineBands);
  });

  it.each([
    ['an unsure value', '024', 0.4],
    ['an empty value', '', 0.99],
  ])('sends %s for review', async (_, text, confidence) => {
    expect(await readOnce(text, confidence).reading).toMatchObject({ value: text, status: 'review' });
  });
});

describe('createCombRoutedFieldReader', () => {
  const createReader = () => {
    const combEngine = createFakeCropReader({ name: 'comb', text: '024', confidence: 0.92 });
    const otherEngine = createFakeCropReader({ name: 'other', text: 'Chan', confidence: 0.4 });
    const reader = createCombRoutedFieldReader({
      combEngine,
      otherEngine,
      confidenceThreshold: THRESHOLD,
    });
    return { combEngine, otherEngine, reader };
  };

  it('reads a comb field with the comb engine', async () => {
    const { combEngine, otherEngine, reader } = createReader();

    const reading = await reader.readField(CROP, 'number', { isCombField: true });

    expect(reading).toMatchObject({ value: '024', status: 'confirmed' });
    expect(reading.readings).toEqual([expect.objectContaining({ engine: 'comb', model: 'comb-model' })]);
    expect(reading.readings[0]?.fellBackFrom).toBeUndefined();
    expect(combEngine.callCount).toBe(1);
    expect(otherEngine.callCount).toBe(0);
  });

  it.each([
    ['a field that is not a comb', { isCombField: false }],
    ['a field with no comb answer', {}],
    ['a field read with no options', undefined],
  ])('reads %s with the other engine, checking it against the threshold', async (_, options) => {
    const { combEngine, otherEngine, reader } = createReader();

    const reading = await reader.readField(CROP, 'text', options);

    expect(reading).toMatchObject({ value: 'Chan', status: 'review' });
    expect(otherEngine.callCount).toBe(1);
    expect(combEngine.callCount).toBe(0);
  });

  it.each([
    ['a date field', 'date' as const, {}],
    [
      'a field with a date window',
      'text' as const,
      { format: dateWindowFormat({ maxAgeMonths: 6, allowsFutureDates: false }) },
    ],
  ])('reads %s with the other engine even when it is a comb', async (_, fieldType, options) => {
    const { combEngine, otherEngine, reader } = createReader();

    const reading = await reader.readField(CROP, fieldType, { ...options, isCombField: true });

    expect(reading.readings[0]?.fellBackFrom).toBeUndefined();
    expect(otherEngine.callCount).toBe(1);
    expect(combEngine.callCount).toBe(0);
  });

  const createReaderWithFailingComb = (error: Error) => {
    const combEngine: CropReader = {
      name: 'comb',
      read: async () => {
        throw error;
      },
    };
    const otherEngine = createFakeCropReader({ name: 'other', text: '024', confidence: 0.92 });
    const reader = createCombRoutedFieldReader({
      combEngine,
      otherEngine,
      confidenceThreshold: THRESHOLD,
    });
    return { otherEngine, reader };
  };

  it("reads a comb field with the other engine while the comb engine's server is down, saying so", async () => {
    const { otherEngine, reader } = createReaderWithFailingComb(
      new CombModelUnavailableError('http://127.0.0.1:8765'),
    );

    const reading = await reader.readField(CROP, 'text', { isCombField: true });

    expect(reading).toMatchObject({ value: '024', status: 'confirmed' });
    expect(reading.readings).toEqual([
      expect.objectContaining({ engine: 'other', model: 'other-model', fellBackFrom: 'comb' }),
    ]);
    expect(otherEngine.callCount).toBe(1);
  });

  it('does not hide any other failure of the comb engine', async () => {
    const { otherEngine, reader } = createReaderWithFailingComb(new RangeError('bad crop'));

    await expect(reader.readField(CROP, 'text', { isCombField: true })).rejects.toThrow('bad crop');
    expect(otherEngine.callCount).toBe(0);
  });

  it('passes the allowed characters on to the engine it picks', async () => {
    const { combEngine, reader } = createReader();

    await reader.readField(CROP, 'text', { isCombField: true, format: digitsFormat() });

    const [combField] = combEngine.readOptions;
    expect([...(combField?.allowedCharacters ?? [])].sort().join('')).toBe(' 0123456789');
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
