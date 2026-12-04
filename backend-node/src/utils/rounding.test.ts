import { roundHalfToEven, roundToDecimals } from './rounding.js';

describe('roundHalfToEven', () => {
  it.each([
    [2.5, 2],
    [3.5, 4],
    [-2.5, -2],
    [-3.5, -4],
    [2.4, 2],
    [2.6, 3],
    [7, 7],
  ])('rounds %d to %d', (value, expected) => {
    expect(roundHalfToEven(value)).toBe(expected);
  });
});

describe('roundToDecimals', () => {
  it('keeps the given number of decimal places', () => {
    expect(roundToDecimals(0.987654, 4)).toBe(0.9877);
    expect(roundToDecimals(1, 4)).toBe(1);
  });
});
