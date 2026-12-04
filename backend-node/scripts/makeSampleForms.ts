/**
 * Generate a bilingual blank form and handwriting-style filled copies for trying the app.
 *
 * Run from backend/:  npm run make-sample-forms
 * Writes to data/samples/: blank_form.png, filled_01.jpg + filled_01.json, ...
 * The filled copies are rotated, scaled and noisy so alignment is exercised like a real scan.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { getSettings } from '../src/config.js';
import { cv } from '../src/imaging/openCv.js';
import { NORMALISED_PAGE_WIDTH } from '../src/imaging/page.js';
import { fromMat, toMat, withMatScope, type Raster } from '../src/imaging/raster.js';
import {
  FontNotInstalledError,
  HANDWRITING_FONTS,
  PRINTED_FONTS,
  findFont,
  renderText,
  type InstalledFont,
} from './fonts.js';
import { createSeededRandom, type SeededRandom } from './seededRandom.js';

const PAGE_HEIGHT = 2339;
const INK = '#141414';
const HANDWRITING_INK = '#192d8c';
const PRINTED_FONT_SIZE = 34;
const TITLE_FONT_SIZE = 48;
const HANDWRITING_FONT_SIZE = 44;
const RANDOM_SEED = 7;
const LINE_THICKNESS = 3;
const SCAN_BORDER_LEVEL = 250;
const NOISE_SPREAD = 6;
const BLUR_KERNEL_SIZE = 3;
const JPEG_QUALITY = 95;
const MAX_LEVEL = 255;
const INK_RGB = [20, 20, 20] as const;

const UNDERLINE_FIELDS = [
  ['姓名 Full Name:', 'full_name', 260],
  ['出生日期 Date of Birth:', 'date_of_birth', 400],
  ['电话 Phone:', 'phone', 520],
  ['地址 Address:', 'address', 640],
] as const;
const TABLE_FIELDS = [
  ['雇主 Employer', 'employer'],
  ['月薪 Monthly Salary', 'monthly_salary'],
  ['供款金额 Contribution', 'contribution'],
] as const;
const TABLE_TOP = 820;
const TABLE_ROW_HEIGHT = 110;
const TABLE_LEFT = 120;
const TABLE_SPLIT = 620;
const TABLE_RIGHT = 1530;
const SIGNED_DATE_LABEL = ['签署日期 Signed Date:', 'signed_date', 1260] as const;
const LABEL_LEFT = 120;
const UNDERLINE_RIGHT = 1530;
const UNDERLINE_OFFSET_PX = 46;
const UNDERLINE_GAP_PX = 16;
const HANDWRITING_GAP_PX = 40;

type SampleValues = Record<string, string>;

const FILLED_SAMPLES: SampleValues[] = [
  {
    full_name: '陈大文 Chan Tai Man',
    date_of_birth: '1985-03-12',
    phone: '9123 4567',
    address: '香港九龙弥敦道88号',
    employer: '东方贸易有限公司',
    monthly_salary: '28500',
    contribution: '1425',
    signed_date: '2026-11-20',
  },
  {
    full_name: '李小红 Lee Siu Hung',
    date_of_birth: '1992-07-08',
    phone: '6688 1234',
    address: '上海市浦东新区世纪大道100号',
    employer: 'Harbour Logistics Ltd',
    monthly_salary: '41000',
    contribution: '1500',
    signed_date: '2026-10-02',
  },
  {
    full_name: '王建国 Wong Kin Kwok',
    date_of_birth: '1978-12-30',
    phone: '5432 9876',
    address: '广州市天河区体育西路1号',
    employer: '新城建筑工程',
    monthly_salary: '19800',
    contribution: '990',
    signed_date: '',
  },
];

type Fonts = { printed: InstalledFont; handwriting: InstalledFont };
type Position = { left: number; top: number };

const solidBlock = (width: number, height: number): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: INK_RGB[0], g: INK_RGB[1], b: INK_RGB[2] },
    },
  })
    .png()
    .toBuffer();

const horizontalLine = async (
  left: number,
  right: number,
  y: number,
): Promise<OverlayOptions> => ({
  input: await solidBlock(right - left, LINE_THICKNESS),
  left,
  top: y - 1,
});

const rectangleOutline = async (
  left: number,
  top: number,
  right: number,
  bottom: number,
): Promise<OverlayOptions[]> => {
  const width = right - left;
  const height = bottom - top;
  return [
    { input: await solidBlock(width, LINE_THICKNESS), left, top },
    { input: await solidBlock(width, LINE_THICKNESS), left, top: bottom - LINE_THICKNESS },
    { input: await solidBlock(LINE_THICKNESS, height), left, top },
    { input: await solidBlock(LINE_THICKNESS, height), left: right - LINE_THICKNESS, top },
  ];
};

const textLayer = async (
  text: string,
  position: Position,
  style: { font: InstalledFont; size: number; colour: string },
): Promise<{ layer: OverlayOptions; width: number }> => {
  const rendered = await renderText(text, style);
  return { layer: { input: rendered.image, ...position }, width: rendered.width };
};

const labelWidth = async (label: string, font: InstalledFont): Promise<number> =>
  (await renderText(label, { font, size: PRINTED_FONT_SIZE, colour: INK })).width;

const drawBlankForm = async (font: InstalledFont): Promise<Buffer> => {
  const printed = { font, size: PRINTED_FONT_SIZE, colour: INK };
  const layers: OverlayOptions[] = [];
  const title = await textLayer(
    '强积金成员登记表 MPF Member Enrolment Form',
    { left: LABEL_LEFT, top: 110 },
    { font, size: TITLE_FONT_SIZE, colour: INK },
  );
  layers.push(title.layer);
  for (const [label, , top] of UNDERLINE_FIELDS) {
    const labelText = await textLayer(label, { left: LABEL_LEFT, top }, printed);
    const labelRight = labelText.width + LABEL_LEFT + UNDERLINE_GAP_PX;
    layers.push(
      labelText.layer,
      await horizontalLine(labelRight, UNDERLINE_RIGHT, top + UNDERLINE_OFFSET_PX),
    );
  }
  for (const [row, [label]] of TABLE_FIELDS.entries()) {
    const rowTop = TABLE_TOP + row * TABLE_ROW_HEIGHT;
    const rowBottom = rowTop + TABLE_ROW_HEIGHT;
    layers.push(
      ...(await rectangleOutline(TABLE_LEFT, rowTop, TABLE_SPLIT, rowBottom)),
      ...(await rectangleOutline(TABLE_SPLIT, rowTop, TABLE_RIGHT, rowBottom)),
      (await textLayer(label, { left: TABLE_LEFT + 20, top: rowTop + 34 }, printed)).layer,
    );
  }
  const [signedLabel, , signedTop] = SIGNED_DATE_LABEL;
  const signed = await textLayer(signedLabel, { left: LABEL_LEFT, top: signedTop }, printed);
  layers.push(signed.layer);
  return sharp({
    create: {
      width: NORMALISED_PAGE_WIDTH,
      height: PAGE_HEIGHT,
      channels: 3,
      background: '#ffffff',
    },
  })
    .composite(layers)
    .png()
    .toBuffer();
};

const fieldAnchor = async (key: string, font: InstalledFont): Promise<Position> => {
  for (const [label, fieldKey, top] of [...UNDERLINE_FIELDS, SIGNED_DATE_LABEL]) {
    if (fieldKey === key) {
      const left = (await labelWidth(label, font)) + LABEL_LEFT + HANDWRITING_GAP_PX;
      return { left, top: top - 8 };
    }
  }
  const row = TABLE_FIELDS.findIndex(([, fieldKey]) => fieldKey === key);
  if (row === -1) {
    throw new RangeError(`Unknown field ${key}`);
  }
  return { left: TABLE_SPLIT + 30, top: TABLE_TOP + row * TABLE_ROW_HEIGHT + 26 };
};

const fillForm = async (
  blank: Buffer,
  values: SampleValues,
  fonts: Fonts,
  random: SeededRandom,
): Promise<Buffer> => {
  const layers: OverlayOptions[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value === '') {
      continue;
    }
    const size = HANDWRITING_FONT_SIZE + random.integer(-4, 4);
    const anchor = await fieldAnchor(key, fonts.printed);
    const position = {
      left: anchor.left + random.integer(0, 30),
      top: anchor.top + random.integer(-4, 4),
    };
    const style = { font: fonts.handwriting, size, colour: HANDWRITING_INK };
    layers.push((await textLayer(value, position, style)).layer);
  }
  return sharp(blank).composite(layers).png().toBuffer();
};

const toBgrRaster = async (png: Buffer): Promise<Raster> => {
  const { data, info } = await sharp(png)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bgr = Uint8Array.from(data);
  for (let index = 0; index < bgr.length; index += 3) {
    [bgr[index], bgr[index + 2]] = [data[index + 2] ?? 0, data[index] ?? 0];
  }
  return { width: info.width, height: info.height, channels: 3, data: bgr };
};

const toJpeg = async (page: Raster): Promise<Buffer> => {
  const rgb = Buffer.from(page.data);
  for (let index = 0; index < rgb.length; index += 3) {
    [rgb[index], rgb[index + 2]] = [page.data[index + 2] ?? 0, page.data[index] ?? 0];
  }
  return sharp(rgb, { raw: { width: page.width, height: page.height, channels: 3 } })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
};

const addNoise = (page: Raster, random: SeededRandom): Raster => {
  const noisy = page.data.map((value) =>
    Math.min(Math.max(Math.round(value + random.normal() * NOISE_SPREAD), 0), MAX_LEVEL),
  );
  return { ...page, data: noisy };
};

const simulateScan = (page: Raster, random: SeededRandom): Raster => {
  const angle = random.uniform(-2, 2);
  const scale = random.uniform(0.9, 0.97);
  const shiftX = random.uniform(-30, 30);
  const shiftY = random.uniform(-30, 30);
  const scanned = withMatScope((track) => {
    const centre = new cv.Point(page.width / 2, page.height / 2);
    const transform = track(cv.getRotationMatrix2D(centre, angle, scale));
    transform.data64F[2] = (transform.data64F[2] ?? 0) + shiftX;
    transform.data64F[5] = (transform.data64F[5] ?? 0) + shiftY;
    const output = track(new cv.Mat());
    const border = new cv.Scalar(SCAN_BORDER_LEVEL, SCAN_BORDER_LEVEL, SCAN_BORDER_LEVEL, 0);
    const size = new cv.Size(page.width, page.height);
    const source = toMat(page, track);
    cv.warpAffine(source, output, transform, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, border);
    return fromMat(output);
  });
  const noisy = addNoise(scanned, random);
  return withMatScope((track) => {
    const blurred = track(new cv.Mat());
    const kernel = new cv.Size(BLUR_KERNEL_SIZE, BLUR_KERNEL_SIZE);
    cv.GaussianBlur(toMat(noisy, track), blurred, kernel, 0);
    return fromMat(blurred);
  });
};

const main = async (): Promise<void> => {
  const outputDir = join(getSettings().dataDir, 'samples');
  mkdirSync(outputDir, { recursive: true });
  const fonts: Fonts = {
    printed: findFont(PRINTED_FONTS),
    handwriting: findFont(HANDWRITING_FONTS),
  };
  const random = createSeededRandom(RANDOM_SEED);

  const blank = await drawBlankForm(fonts.printed);
  writeFileSync(join(outputDir, 'blank_form.png'), blank);
  for (const [index, values] of FILLED_SAMPLES.entries()) {
    const name = `filled_${String(index + 1).padStart(2, '0')}`;
    const filledPage = await toBgrRaster(await fillForm(blank, values, fonts, random));
    const filled = simulateScan(filledPage, random);
    writeFileSync(join(outputDir, `${name}.jpg`), await toJpeg(filled));
    writeFileSync(join(outputDir, `${name}.json`), JSON.stringify(values, null, 2), 'utf-8');
  }
  console.log(`Wrote blank_form.png and ${FILLED_SAMPLES.length} filled samples to ${outputDir}`);
};

try {
  await main();
} catch (error) {
  if (!(error instanceof FontNotInstalledError)) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
