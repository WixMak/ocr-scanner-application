export type SortKey = number | readonly number[];

const toKeyParts = (key: SortKey): readonly number[] => (typeof key === 'number' ? [key] : key);

export const compareSortKeys = (first: SortKey, second: SortKey): number => {
  const firstParts = toKeyParts(first);
  const secondParts = toKeyParts(second);
  const sharedLength = Math.min(firstParts.length, secondParts.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = (firstParts[index] ?? 0) - (secondParts[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return firstParts.length - secondParts.length;
};

/** A stable sort that returns a new array, so equal keys keep their original order. */
export const sortedBy = <Item>(items: Iterable<Item>, keyOf: (item: Item) => SortKey): Item[] =>
  [...items].sort((first, second) => compareSortKeys(keyOf(first), keyOf(second)));

/** The first item with the smallest key, or undefined when there are none. */
export const minBy = <Item>(
  items: Iterable<Item>,
  keyOf: (item: Item) => SortKey,
): Item | undefined => {
  let best: { item: Item; key: SortKey } | undefined;
  for (const item of items) {
    const key = keyOf(item);
    if (best === undefined || compareSortKeys(key, best.key) < 0) {
      best = { item, key };
    }
  }
  return best?.item;
};

/** The first item with the largest key, or undefined when there are none. */
export const maxBy = <Item>(
  items: Iterable<Item>,
  keyOf: (item: Item) => SortKey,
): Item | undefined => {
  let best: { item: Item; key: SortKey } | undefined;
  for (const item of items) {
    const key = keyOf(item);
    if (best === undefined || compareSortKeys(key, best.key) > 0) {
      best = { item, key };
    }
  }
  return best?.item;
};

export const pairwise = <Item>(items: Iterable<Item>): [Item, Item][] => {
  const pairs: [Item, Item][] = [];
  let previous: { item: Item } | undefined;
  for (const item of items) {
    if (previous !== undefined) {
      pairs.push([previous.item, item]);
    }
    previous = { item };
  }
  return pairs;
};
