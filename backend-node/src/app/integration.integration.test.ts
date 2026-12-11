/**
 * Runs the local PaddleOCR recognition model.
 *
 * Run with:  npm run test:integration
 */
import sharp from 'sharp';
import { PRINTED_FONTS, findFont, renderText } from '../../scripts/fonts.js';
import { createFieldValueReader } from '../api/dependencies.js';
import { readSettings } from './config.js';
import { decodeImage } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';

const PRINTED_FONT_SIZE = 36;
const TEXT_OFFSET_PX = 20;

const renderTextImage = async (text: string, width: number, height: number): Promise<Raster> => {
  const rendered = await renderText(text, {
    font: findFont(PRINTED_FONTS),
    size: PRINTED_FONT_SIZE,
    colour: '#000000',
  });
  const page = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .composite([{ input: rendered.image, left: TEXT_OFFSET_PX, top: TEXT_OFFSET_PX }])
    .png()
    .toBuffer();
  const image = await decodeImage(page);
  if (image === null) {
    throw new Error('Could not render the text');
  }
  return image;
};

describe('the field value reader with the real model', () => {
  it('reads mixed Chinese and digits', async () => {
    const reader = createFieldValueReader(readSettings());
    const crop = await renderTextImage('电话 91234567', 600, 90);

    const reading = await reader.readField(crop, 'text');

    expect(reading.status).toBe('confirmed');
    expect(reading.value.replaceAll(' ', '')).toContain('91234567');
    expect(reading.readings[0]?.durationMs).toBeGreaterThan(0);
  });
});
