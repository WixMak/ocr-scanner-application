import { bottomEdge, createBoundingBox, isSameBox, rightEdge } from './boundingBox.js';

const box = { x: 10, y: 20, width: 30, height: 40 };

describe('bounding box helpers', () => {
  it('gives the right and bottom edges', () => {
    expect([rightEdge(box), bottomEdge(box)]).toEqual([40, 60]);
  });

  it('compares boxes by value', () => {
    expect(isSameBox(box, { ...box })).toBe(true);
    expect(isSameBox(box, { ...box, height: 41 })).toBe(false);
  });

  it('creates a valid box', () => {
    expect(createBoundingBox(box)).toEqual(box);
  });

  it.each([
    ['a negative position', { ...box, x: -1 }],
    ['no width', { ...box, width: 0 }],
    ['a fractional size', { ...box, height: 1.5 }],
  ])('refuses a box with %s', (_description, invalid) => {
    expect(() => createBoundingBox(invalid)).toThrow(RangeError);
  });
});
