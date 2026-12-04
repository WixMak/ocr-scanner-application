import { parentPort } from 'node:worker_threads';
import type { WorkerReply } from '../../imaging/fieldAlignmentMessages.js';

if (parentPort === null) {
  throw new Error('unexpectedReplyWorker must run as a worker thread');
}
const port = parentPort;

port.on('message', () => port.postMessage({ kind: 'something else' }));
port.postMessage({ kind: 'ready' } satisfies WorkerReply);
