import { compareSortKeys, maxBy, minBy, pairwise, sortedBy } from './ordering.js';

type Item = { name: string; size: number; row: number };

const items: Item[] = [
  { name: 'first', size: 2, row: 1 },
  { name: 'second', size: 1, row: 1 },
  { name: 'third', size: 2, row: 0 },
];

describe('sortedBy', () => {
  it('keeps items with equal keys in their original order', () => {
    expect(sortedBy(items, (item) => item.size).map((item) => item.name)).toEqual([
      'second',
      'first',
      'third',
    ]);
  });

  it('sorts by each part of a compound key in turn', () => {
    expect(sortedBy(items, (item) => [item.row, item.size]).map((item) => item.name)).toEqual([
      'third',
      'second',
      'first',
    ]);
  });

  it('leaves the original array untouched', () => {
    const original = [...items];

    sortedBy(items, (item) => item.size);

    expect(items).toEqual(original);
  });
});

describe('minBy and maxBy', () => {
  it('pick the first item when several share the best key', () => {
    expect(maxBy(items, (item) => item.size)?.name).toBe('first');
    expect(minBy(items, (item) => [item.size, item.row])?.name).toBe('second');
  });

  it('return undefined for no items', () => {
    expect(minBy([], (value: number) => value)).toBeUndefined();
    expect(maxBy([], (value: number) => value)).toBeUndefined();
  });
});

describe('compareSortKeys', () => {
  it('orders a shorter key before a longer one that starts the same', () => {
    expect(compareSortKeys([1], [1, 0])).toBeLessThan(0);
    expect(compareSortKeys([1, 2], [1, 2])).toBe(0);
  });
});

describe('pairwise', () => {
  it('pairs each item with the next one', () => {
    expect(pairwise([1, 2, 3])).toEqual([
      [1, 2],
      [2, 3],
    ]);
    expect(pairwise([1])).toEqual([]);
  });
});
