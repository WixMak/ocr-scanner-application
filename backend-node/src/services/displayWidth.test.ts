import { displayWidth } from './displayWidth.js';

describe('displayWidth', () => {
  it.each([
    ['Name', 4],
    ['姓名', 4],
    ['姓名 Name', 9],
    ['：', 2],
    ['한', 2],
    ['', 0],
  ])('measures %s as %i columns', (text, expected) => {
    expect(displayWidth(text)).toBe(expected);
  });
});
