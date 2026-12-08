import { createRequire } from 'node:module';
import type { CV } from '@techstark/opencv-js';

type OpenCvRuntimeLoader = {
  onRuntimeInitialized?: () => void;
};

// The runtime has its own `then` method, so it must never be the value a promise resolves to:
// the promise would keep adopting it and never settle.
type LoadedOpenCv = { runtime: CV };

const PROCESS_EVENTS = ['uncaughtException', 'unhandledRejection'] as const;
type ProcessEvent = (typeof PROCESS_EVENTS)[number];
type ListenersByEvent = Map<ProcessEvent, Set<unknown>>;

const isReadyRuntime = (runtime: unknown): runtime is CV =>
  typeof runtime === 'object' && runtime !== null && 'Mat' in runtime;

const isRuntimeLoader = (runtime: unknown): runtime is OpenCvRuntimeLoader =>
  typeof runtime === 'object' && runtime !== null;

const recordProcessListeners = (): ListenersByEvent =>
  new Map(PROCESS_EVENTS.map((event) => [event, new Set<unknown>(process.listeners(event))]));

// The WebAssembly build installs process-wide handlers that print its whole source and abort on
// any unhandled error; remove them so Node's own error handling and stack traces stay in charge.
const removeListenersAddedSince = (before: ListenersByEvent): void => {
  PROCESS_EVENTS.forEach((event) => {
    process
      .listeners(event)
      .filter((listener) => !before.get(event)?.has(listener))
      .forEach((listener) => process.removeListener(event, listener));
  });
};

const loadOpenCv = async (): Promise<LoadedOpenCv> => {
  const require = createRequire(import.meta.url);
  const listenersBefore = recordProcessListeners();
  const runtime: unknown = require('@techstark/opencv-js');
  removeListenersAddedSince(listenersBefore);
  if (isReadyRuntime(runtime)) {
    return { runtime };
  }
  if (!isRuntimeLoader(runtime)) {
    throw new Error('OpenCV could not be loaded');
  }
  await new Promise<void>((resolve) => {
    runtime.onRuntimeInitialized = resolve;
  });
  if (!isReadyRuntime(runtime)) {
    throw new Error('OpenCV did not finish loading');
  }
  return { runtime };
};

export const cv: CV = (await loadOpenCv()).runtime;
