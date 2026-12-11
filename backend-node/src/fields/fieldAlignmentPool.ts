import { Worker } from 'node:worker_threads';
import type { BoundingBox } from '../shared/schemas.js';
import { alignFieldArea, type FieldArea } from './fieldAlignment.js';
import {
  UNKNOWN_TASK_ID,
  workerReplySchema,
  type AlignmentTask,
  type WorkerReply,
} from './fieldAlignmentMessages.js';
import type { Raster } from '../shared/raster.js';

/** Lines up field areas of a filled page with the blank form; see `alignFieldArea`. */
export type FieldAligner = {
  /** Get ready before the first form, so it isn't kept waiting. */
  start: () => Promise<void>;
  align: (filledPage: Raster, blankPage: Raster, area: BoundingBox) => Promise<FieldArea>;
  close: () => Promise<void>;
};

/** Lines fields up one after another on the calling thread. */
export const inProcessFieldAligner: FieldAligner = {
  start: async () => {},
  align: async (filledPage, blankPage, area) => alignFieldArea(filledPage, blankPage, area),
  close: async () => {},
};

const FIELD_ALIGNMENT_WORKER_URL = new URL('./fieldAlignmentWorker.ts', import.meta.url);
// The workers run the TypeScript source, as the server does, so they load it through tsx too.
const WORKER_EXEC_ARGV = ['--import', 'tsx'];

type PendingTask = {
  message: AlignmentTask;
  resolve: (fieldArea: FieldArea) => void;
  reject: (error: Error) => void;
};

type PoolWorker = {
  worker: Worker;
  isReady: boolean;
  currentTask?: PendingTask;
};

type WorkerFieldAlignerOptions = {
  workerCount: number;
  workerUrl?: URL;
};

export class FieldAlignerClosedError extends Error {
  constructor() {
    super('The field aligner was closed');
    this.name = 'FieldAlignerClosedError';
  }
}

const toError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new Error(String(reason));

/** Every page is copied into shared memory once, so the workers read it without copies of their own. */
const copyToSharedMemory = (page: Raster): Raster => {
  const data = new Uint8Array(new SharedArrayBuffer(page.data.byteLength));
  data.set(page.data);
  return { ...page, data };
};

/**
 * Lines fields up on `workerCount` worker threads, so a form's fields use several CPU cores. Workers
 * start on `start` or the first `align`. A worker that crashes is replaced; if the workers cannot
 * start at all, every waiting and later `align` fails with the reason.
 */
export const createWorkerFieldAligner = ({
  workerCount,
  workerUrl = FIELD_ALIGNMENT_WORKER_URL,
}: WorkerFieldAlignerOptions): FieldAligner => {
  const poolWorkers = new Set<PoolWorker>();
  const waitingTasks: PendingTask[] = [];
  const sharedPages = new WeakMap<Raster, Raster>();
  let startup: Promise<void> | undefined;
  let stopReason: Error | undefined;
  let nextTaskId = 0;

  const toSharedPage = (page: Raster): Raster => {
    const shared = sharedPages.get(page) ?? copyToSharedMemory(page);
    sharedPages.set(page, shared);
    return shared;
  };

  const failAll = (error: Error): void => {
    stopReason = error;
    waitingTasks.splice(0).forEach((task) => task.reject(error));
  };

  const dispatchWaitingTasks = (): void => {
    for (const poolWorker of poolWorkers) {
      if (!poolWorker.isReady || poolWorker.currentTask !== undefined) {
        continue;
      }
      const task = waitingTasks.shift();
      if (task === undefined) {
        return;
      }
      poolWorker.currentTask = task;
      poolWorker.worker.postMessage(task.message);
    }
  };

  const finishCurrentTask = (poolWorker: PoolWorker, reply: WorkerReply): void => {
    const task = poolWorker.currentTask;
    poolWorker.currentTask = undefined;
    if (reply.kind === 'aligned') {
      task?.resolve(reply.fieldArea);
    }
    if (reply.kind === 'failed') {
      task?.reject(new Error(reply.errorMessage));
    }
  };

  const spawnWorker = (): Promise<void> =>
    new Promise((resolveReady, rejectReady) => {
      const poolWorker: PoolWorker = {
        worker: new Worker(workerUrl, { execArgv: WORKER_EXEC_ARGV }),
        isReady: false,
      };
      poolWorkers.add(poolWorker);
      poolWorker.worker.on('message', (message: unknown) => {
        const parsed = workerReplySchema.safeParse(message);
        const reply: WorkerReply = parsed.success
          ? parsed.data
          : {
              kind: 'failed',
              taskId: UNKNOWN_TASK_ID,
              errorMessage: `Unexpected worker reply: ${parsed.error.message}`,
            };
        if (reply.kind === 'ready') {
          poolWorker.isReady = true;
          resolveReady();
        } else {
          finishCurrentTask(poolWorker, reply);
        }
        dispatchWaitingTasks();
      });
      poolWorker.worker.on('error', (reason: unknown) => {
        const error = toError(reason);
        poolWorkers.delete(poolWorker);
        poolWorker.currentTask?.reject(error);
        if (!poolWorker.isReady) {
          rejectReady(error);
          return;
        }
        spawnWorker().catch((reason: unknown) => failAll(toError(reason)));
      });
    });

  const start = (): Promise<void> => {
    if (stopReason !== undefined) {
      return Promise.reject(stopReason);
    }
    startup ??= Promise.all(Array.from({ length: workerCount }, spawnWorker)).then(
      () => undefined,
      (reason: unknown) => {
        const error = toError(reason);
        failAll(error);
        throw error;
      },
    );
    return startup;
  };

  const align = (filledPage: Raster, blankPage: Raster, area: BoundingBox): Promise<FieldArea> => {
    if (stopReason !== undefined) {
      return Promise.reject(stopReason);
    }
    // Start-up failures reach the task through failAll, so this promise only needs to be started.
    start().catch(() => undefined);
    return new Promise((resolve, reject) => {
      nextTaskId += 1;
      const message = {
        taskId: nextTaskId,
        filledPage: toSharedPage(filledPage),
        blankPage: toSharedPage(blankPage),
        area,
      };
      waitingTasks.push({ message, resolve, reject });
      dispatchWaitingTasks();
    });
  };

  const close = async (): Promise<void> => {
    failAll(new FieldAlignerClosedError());
    const closing = [...poolWorkers];
    poolWorkers.clear();
    closing.forEach((poolWorker) => poolWorker.currentTask?.reject(new FieldAlignerClosedError()));
    await Promise.all(closing.map((poolWorker) => poolWorker.worker.terminate()));
  };

  return { start, align, close };
};
