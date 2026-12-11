import { WHITE_BGR } from '../pages/page.js';
import { createRaster } from '../shared/raster.js';
import { millisecondsSince, startTimer } from '../shared/timing.js';
import type { CropReader } from './types.js';

const WARM_UP_CROP_WIDTH_PX = 64;
const WARM_UP_CROP_HEIGHT_PX = 32;
const [WHITE_LEVEL] = WHITE_BGR;

export type ModelWarmUp = {
  name: string;
  isReady: boolean;
  durationMs: number;
};

const warmUpCrop = createRaster(WARM_UP_CROP_WIDTH_PX, WARM_UP_CROP_HEIGHT_PX, 3, WHITE_LEVEL);

const warmUp = async (reader: CropReader): Promise<ModelWarmUp> => {
  const startedAt = startTimer();
  try {
    await reader.read(warmUpCrop);
    return { name: reader.name, isReady: true, durationMs: millisecondsSince(startedAt) };
  } catch {
    return { name: reader.name, isReady: false, durationMs: millisecondsSince(startedAt) };
  }
};

/**
 * Read a blank crop once with each reader, so its model is loaded before the first form instead of
 * during it. Never throws: a model that is not ready is reported, and loads on first use as before.
 */
export const warmUpModels = (readers: readonly CropReader[]): Promise<ModelWarmUp[]> =>
  Promise.all(readers.map(warmUp));
