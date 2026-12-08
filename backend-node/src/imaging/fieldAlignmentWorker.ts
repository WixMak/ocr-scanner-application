import { parentPort } from 'node:worker_threads';
import { runAlignmentTask, type WorkerReply } from './fieldAlignmentMessages.js';

if (parentPort === null) {
  throw new Error('fieldAlignmentWorker must run as a worker thread');
}
const port = parentPort;

port.on('message', (message: unknown) => port.postMessage(runAlignmentTask(message)));
port.postMessage({ kind: 'ready' } satisfies WorkerReply);
