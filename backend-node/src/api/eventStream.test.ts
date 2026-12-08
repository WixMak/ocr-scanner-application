import { text } from 'node:stream/consumers';
import { createEventStream } from './eventStream.js';

describe('createEventStream', () => {
  it('sends each event as one line of JSON', async () => {
    const events = createEventStream<{ step: number }>();

    events.send({ step: 1 });
    events.send({ step: 2 });
    events.close();

    await expect(text(events.stream)).resolves.toBe('{"step":1}\n{"step":2}\n');
  });

  it('drops events sent after closing', async () => {
    const events = createEventStream<{ step: number }>();

    events.send({ step: 1 });
    events.close();
    events.send({ step: 2 });
    events.close();

    await expect(text(events.stream)).resolves.toBe('{"step":1}\n');
  });

  it('drops events once the client has gone', () => {
    const events = createEventStream<{ step: number }>();
    events.stream.destroy();

    expect(() => {
      events.send({ step: 1 });
      events.close();
    }).not.toThrow();
  });
});
