import type { BoundingBox } from './schemas.js';

export const rightEdge = (box: BoundingBox): number => box.x + box.width;

export const bottomEdge = (box: BoundingBox): number => box.y + box.height;

export const isSameBox = (first: BoundingBox, second: BoundingBox): boolean =>
  first.x === second.x &&
  first.y === second.y &&
  first.width === second.width &&
  first.height === second.height;

const isValidBox = ({ x, y, width, height }: BoundingBox): boolean =>
  [x, y, width, height].every(Number.isInteger) && x >= 0 && y >= 0 && width > 0 && height > 0;

/** Refuses a box no template could store, as the saved schema would, instead of passing it on. */
export const createBoundingBox = (box: BoundingBox): BoundingBox => {
  if (!isValidBox(box)) {
    throw new RangeError(`Invalid bounding box: ${JSON.stringify(box)}`);
  }
  return { x: box.x, y: box.y, width: box.width, height: box.height };
};
