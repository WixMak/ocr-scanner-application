import { parentPort } from 'node:worker_threads';
import { runAlignmentTask, type WorkerReply } from '../../imaging/fieldAlignmentMessages.js';
import { isCrashingTask } from './workerBehaviour.js';

if (parentPort === null) {
  throw new Error('crashingAlignmentWorker must run as a worker thread');
}
const port = parentPort;

port.on('message', (message: unknown) => {
  if (isCrashingTask(message)) {
    throw new Error('The worker crashed');
  }
  port.postMessage(runAlignmentTask(message));
});
port.postMessage({ kind: 'ready' } satisfies WorkerReply);
