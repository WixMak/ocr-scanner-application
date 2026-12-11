import { PaddleModelUnavailableError } from '../shared/errors.js';
import { cropBox } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';
import type { CropReader } from '../reading/types.js';
import type { BoundingBox } from '../shared/schemas.js';
import { toLabel, type DetectedOption, type DetectedSlot } from './fieldDetection.js';

const LABEL_CROP_MARGIN_PX = 4;
const WHITESPACE_RUN_PATTERN = /\s+/g;

type ReadLabel = (labelBox: BoundingBox | null, fallbackLabel: string) => Promise<string>;

/**
 * Name each field after its printed label, and each tick box after the text printed beside it.
 * Without the model the labels can't be read, so the fields are left for the person to name.
 */
export const readFieldLabels = async (
  image: Raster,
  slots: readonly DetectedSlot[],
  printedTextReader: CropReader,
): Promise<DetectedSlot[]> => {
  const readLabel = createLabelReader(image, printedTextReader);
  try {
    const labelledSlots: DetectedSlot[] = [];
    for (const slot of slots) {
      labelledSlots.push(await labelSlot(slot, readLabel));
    }
    return labelledSlots;
  } catch (error) {
    if (error instanceof PaddleModelUnavailableError) {
      return [...slots];
    }
    throw error;
  }
};

const labelSlot = async (slot: DetectedSlot, readLabel: ReadLabel): Promise<DetectedSlot> => {
  const options: DetectedOption[] = [];
  for (const option of slot.options) {
    options.push({ ...option, label: await readLabel(option.labelBox, option.label) });
  }
  return { ...slot, label: await readLabel(slot.labelBox, slot.label), options };
};

/** Table rows share their column heading, so each label box on a page is read only once. */
const createLabelReader = (image: Raster, printedTextReader: CropReader): ReadLabel => {
  const labelsByBox = new Map<string, string>();
  return async (labelBox, fallbackLabel) => {
    if (labelBox === null) {
      return fallbackLabel;
    }
    const boxKey = toBoxKey(labelBox);
    let label = labelsByBox.get(boxKey);
    if (label === undefined) {
      const crop = cropBox(image, labelBox, LABEL_CROP_MARGIN_PX);
      const reading = await printedTextReader.read(crop);
      label = toLabel(reading.text.replace(WHITESPACE_RUN_PATTERN, ' '));
      labelsByBox.set(boxKey, label);
    }
    return label === '' ? fallbackLabel : label;
  };
};

const toBoxKey = ({ x, y, width, height }: BoundingBox): string =>
  [x, y, width, height].join(',');
