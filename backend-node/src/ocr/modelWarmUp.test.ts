import { createFakeCropReader } from '../test/fakes.js';
import { warmUpModels } from './modelWarmUp.js';
import type { CropReader } from './types.js';

const unavailableReader: CropReader = {
  name: 'paddle-missing',
  read: async () => {
    throw new Error('The model file is missing');
  },
};

describe('warmUpModels', () => {
  it('reads a blank crop once with each reader and reports which are ready', async () => {
    const readyReader = createFakeCropReader({ name: 'paddle', text: '', confidence: 0 });

    const warmUps = await warmUpModels([readyReader, unavailableReader]);

    expect(warmUps).toEqual([
      { name: 'paddle', isReady: true, durationMs: expect.any(Number) },
      { name: 'paddle-missing', isReady: false, durationMs: expect.any(Number) },
    ]);
    expect(readyReader.callCount).toBe(1);
  });
});
