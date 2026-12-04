import { mapWithConcurrency } from './concurrency.js';

type Deferred = { promise: Promise<void>; resolve: () => void };

const createDeferred = (): Deferred => {
  let resolve = () => {};
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

describe('mapWithConcurrency', () => {
  it('keeps the items order even when later items finish first', async () => {
    const gates = [createDeferred(), createDeferred(), createDeferred()];

    const resultPromise = mapWithConcurrency(['a', 'b', 'c'], 3, async (item, index) => {
      await gates[index]?.promise;
      return item.toUpperCase();
    });
    gates[2]?.resolve();
    gates[1]?.resolve();
    gates[0]?.resolve();

    await expect(resultPromise).resolves.toEqual(['A', 'B', 'C']);
  });

  it('never runs more calls at once than the limit', async () => {
    const gates = Array.from({ length: 5 }, createDeferred);
    const started: number[] = [];

    const resultPromise = mapWithConcurrency([0, 1, 2, 3, 4], 2, async (item) => {
      started.push(item);
      await gates[item]?.promise;
      return item;
    });
    await flushPromises();
    const startedBeforeAnyFinished = [...started];
    gates[0]?.resolve();
    await flushPromises();
    const startedAfterOneFinished = [...started];
    gates.forEach((gate) => gate.resolve());

    await expect(resultPromise).resolves.toEqual([0, 1, 2, 3, 4]);
    expect(startedBeforeAnyFinished).toEqual([0, 1]);
    expect(startedAfterOneFinished).toEqual([0, 1, 2]);
  });

  it('runs one call at a time with a limit of one', async () => {
    let runningCount = 0;
    let mostRunning = 0;

    await mapWithConcurrency([1, 2, 3], 1, async (item) => {
      runningCount += 1;
      mostRunning = Math.max(mostRunning, runningCount);
      await flushPromises();
      runningCount -= 1;
      return item;
    });

    expect(mostRunning).toBe(1);
  });

  it('starts no further calls after one fails, and throws that failure', async () => {
    const started: number[] = [];

    const resultPromise = mapWithConcurrency([0, 1, 2, 3], 2, async (item) => {
      started.push(item);
      await flushPromises();
      if (item === 0) {
        throw new Error('Ollama is not running');
      }
      return item;
    });

    await expect(resultPromise).rejects.toThrow('Ollama is not running');
    await flushPromises();
    expect(started).toEqual([0, 1]);
  });

  it('returns an empty list for no items', async () => {
    await expect(mapWithConcurrency([], 4, async (item) => item)).resolves.toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses a limit of %d', async (limit) => {
    await expect(mapWithConcurrency([1], limit, async (item) => item)).rejects.toThrow(RangeError);
  });
});
