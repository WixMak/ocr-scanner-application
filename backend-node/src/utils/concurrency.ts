/**
 * Map every item with at most `limit` calls running at once. Results keep the items' order. After
 * one call fails no further calls start, and the first failure is thrown.
 */
export const mapWithConcurrency = async <Item, Result>(
  items: readonly Item[],
  limit: number,
  mapItem: (item: Item, index: number) => Promise<Result>,
): Promise<Result[]> => {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(`The concurrency limit must be a whole number of at least 1, not ${limit}`);
  }
  const results: Result[] = new Array<Result>(items.length);
  const pendingItems = items.entries();
  let hasFailed = false;
  const runWorker = async (): Promise<void> => {
    for (const [index, item] of pendingItems) {
      if (hasFailed) {
        return;
      }
      try {
        results[index] = await mapItem(item, index);
      } catch (error) {
        hasFailed = true;
        throw error;
      }
    }
  };
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, runWorker));
  return results;
};
