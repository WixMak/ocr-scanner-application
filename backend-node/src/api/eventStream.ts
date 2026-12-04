import { PassThrough, type Readable } from 'node:stream';

export const NDJSON_CONTENT_TYPE = 'application/x-ndjson';

export type EventStream<Event> = {
  /** The response body: one JSON event per line. */
  stream: Readable;
  send: (event: Event) => void;
  close: () => void;
};

/** Events sent after the client has gone, or after closing, are dropped. */
export const createEventStream = <Event>(): EventStream<Event> => {
  const stream = new PassThrough();
  return {
    stream,
    send: (event) => {
      if (stream.writable) {
        stream.write(`${JSON.stringify(event)}\n`);
      }
    },
    close: () => {
      if (stream.writable) {
        stream.end();
      }
    },
  };
};
