import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

export type FontChoice = { fileName: string; family: string };

export const PRINTED_FONTS: readonly FontChoice[] = [
  { fileName: 'STHeiti Medium.ttc', family: 'STHeiti' },
  { fileName: 'Hiragino Sans GB.ttc', family: 'Hiragino Sans GB' },
  { fileName: 'Songti.ttc', family: 'Songti SC' },
];
export const HANDWRITING_FONTS: readonly FontChoice[] = [
  { fileName: 'Hanzipen.ttc', family: 'Hanzipen SC' },
  { fileName: 'Hannotate.ttc', family: 'Hannotate SC' },
  { fileName: 'Kaiti.ttc', family: 'Kaiti SC' },
  { fileName: 'STHeiti Light.ttc', family: 'STHeiti' },
];
const FONT_SEARCH_DIRS = [
  '/System/Library/Fonts',
  '/System/Library/Fonts/Supplemental',
  '/Library/Fonts',
  join(homedir(), 'Library/Fonts'),
  '/System/Library/AssetsV2',
];
// Pango sizes fonts in points; at 72 DPI one point is one pixel, as Pillow sized them.
const PIXELS_PER_POINT_DPI = 72;

export type InstalledFont = { path: string; family: string };

export class FontNotInstalledError extends Error {
  constructor(choices: readonly FontChoice[]) {
    super(`None of these fonts are installed: ${choices.map((font) => font.fileName).join(', ')}`);
    this.name = 'FontNotInstalledError';
  }
}

const listEntries = (directory: string): Dirent[] => {
  try {
    return readdirSync(directory, { withFileTypes: true });
  } catch {
    // System folders such as protected font assets can't be listed; skip them like a glob does.
    return [];
  }
};

const findFile = (directory: string, fileName: string): string | undefined => {
  if (!existsSync(directory)) {
    return undefined;
  }
  const pending = [directory];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    for (const entry of listEntries(current)) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
      } else if (entry.name === fileName) {
        return path;
      }
    }
  }
  return undefined;
};

export const findFont = (choices: readonly FontChoice[]): InstalledFont => {
  for (const choice of choices) {
    for (const directory of FONT_SEARCH_DIRS) {
      const path = findFile(directory, choice.fileName);
      if (path !== undefined) {
        return { path, family: choice.family };
      }
    }
  }
  throw new FontNotInstalledError(choices);
};

export type RenderedText = { image: Buffer; width: number; height: number };

const escapeMarkup = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Render one line of text in the font and colour (a CSS hex colour) as a transparent PNG. */
export const renderText = async (
  text: string,
  { font, size, colour }: { font: InstalledFont; size: number; colour: string },
): Promise<RenderedText> => {
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${colour}">${escapeMarkup(text)}</span>`,
      font: `${font.family} ${size}`,
      fontfile: font.path,
      rgba: true,
      dpi: PIXELS_PER_POINT_DPI,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { image: data, width: info.width, height: info.height };
};
