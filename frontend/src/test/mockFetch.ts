type MockResponseInit = {
  status?: number;
  body?: unknown;
  /** Sent as the response body, read as it arrives, as with a streamed response. */
  stream?: ReadableStream<Uint8Array>;
};

export type FetchCall = { method: string; path: string; body: RequestInit['body'] };

export type RouteHandler = (call: FetchCall) => MockResponseInit | Promise<MockResponseInit>;

const OK_STATUS = 200;
const NOT_FOUND_STATUS = 404;
const SUCCESS_STATUS_LIMIT = 300;

const toResponse = ({ status = OK_STATUS, body, stream }: MockResponseInit): Response =>
  ({
    ok: status < SUCCESS_STATUS_LIMIT,
    status,
    body: stream ?? null,
    json: () => (body === undefined ? Promise.reject(new SyntaxError('No body')) : Promise.resolve(body)),
  }) as Response;

/**
 * Mocks the network boundary. Routes are keyed by "METHOD /api/path".
 * Returns every call so tests can assert on what was sent.
 */
export const mockFetch = (routes: Record<string, RouteHandler>) => {
  const calls: FetchCall[] = [];
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? 'GET', path: String(input), body: init?.body };
    calls.push(call);
    const handler = routes[`${call.method} ${call.path}`];
    if (!handler) {
      return toResponse({ status: NOT_FOUND_STATUS, body: { code: 'not_mocked', message: call.path } });
    }
    return toResponse(await handler(call));
  });
  globalThis.fetch = fetchMock;
  return { calls, fetchMock };
};

export const respondWith =
  (body: unknown, status = OK_STATUS): RouteHandler =>
  () => ({ body, status });

export const neverResolve: RouteHandler = () => new Promise(() => undefined);

export const parseJsonBody = (call: FetchCall | undefined): unknown =>
  typeof call?.body === 'string' ? JSON.parse(call.body) : undefined;

const toJsonLines = (events: readonly unknown[]): string =>
  events.map((event) => `${JSON.stringify(event)}\n`).join('');

/** A streamed response the test writes to bit by bit, to check what is shown before it ends. */
export const createStreamedResponse = () => {
  const encoder = new TextEncoder();
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      streamController = controller;
    },
  });
  const controller = (): ReadableStreamDefaultController<Uint8Array> => {
    if (streamController === undefined) {
      throw new Error('The stream has not started');
    }
    return streamController;
  };
  return {
    handler: (() => ({ stream })) satisfies RouteHandler,
    writeText: (text: string) => controller().enqueue(encoder.encode(text)),
    send: (...events: unknown[]) => controller().enqueue(encoder.encode(toJsonLines(events))),
    end: () => controller().close(),
    dropConnection: () => controller().error(new TypeError('network error')),
  };
};

/** Streams the text, then ends. */
export const streamText =
  (text: string): RouteHandler =>
  () => {
    const response = createStreamedResponse();
    response.writeText(text);
    response.end();
    return response.handler();
  };

/** Streams each event as one line of JSON, then ends. */
export const streamEvents = (events: readonly unknown[]): RouteHandler => streamText(toJsonLines(events));
