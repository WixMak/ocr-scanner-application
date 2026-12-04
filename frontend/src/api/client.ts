import type { z } from 'zod';
import { apiErrorBodySchema } from './schemas';

export const API_BASE_PATH = '/api';
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export const CLIENT_ERROR_CODES = {
  network: 'network_error',
  invalidResponse: 'invalid_response',
  unknown: 'unknown_error',
} as const;

type ApiErrorDetails = {
  code: string;
  status: number;
  message: string;
  pageNumbers?: readonly number[];
};

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly pageNumbers: readonly number[];

  constructor({ code, status, message, pageNumbers = [] }: ApiErrorDetails) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.pageNumbers = pageNumbers;
  }
}

const LINE_SEPARATOR = '\n';

/** The server could not be reached, or the connection dropped part-way through a response. */
export const createNetworkError = (): ApiError =>
  new ApiError({
    code: CLIENT_ERROR_CODES.network,
    status: 0,
    message: 'The server could not be reached.',
  });

const createInvalidResponseError = (status: number): ApiError =>
  new ApiError({
    code: CLIENT_ERROR_CODES.invalidResponse,
    status,
    message: 'The server sent an unexpected response.',
  });

const sendRequest = async (path: string, init?: RequestInit): Promise<Response> => {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_PATH}${path}`, init);
  } catch {
    throw createNetworkError();
  }
  if (!response.ok) {
    throw await toApiError(response);
  }
  return response;
};

const toApiError = async (response: Response): Promise<ApiError> => {
  const body: unknown = await response.json().catch(() => null);
  const parsed = apiErrorBodySchema.safeParse(body);
  if (parsed.success) {
    return new ApiError({ ...parsed.data, status: response.status });
  }
  return new ApiError({
    code: CLIENT_ERROR_CODES.unknown,
    status: response.status,
    message: `Request failed with status ${response.status}.`,
  });
};

export const requestJson = async <Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  init?: RequestInit,
): Promise<z.infer<Schema>> => {
  const response = await sendRequest(path, init);
  const parsed = schema.safeParse(await response.json());
  if (!parsed.success) {
    throw createInvalidResponseError(response.status);
  }
  return parsed.data;
};

const readChunk = async (
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<ReadableStreamReadResult<Uint8Array>> => {
  try {
    return await reader.read();
  } catch {
    throw createNetworkError();
  }
};

async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let unfinishedLine = '';
  try {
    for (let chunk = await readChunk(reader); !chunk.done; chunk = await readChunk(reader)) {
      const text = unfinishedLine + decoder.decode(chunk.value, { stream: true });
      const lines = text.split(LINE_SEPARATOR);
      unfinishedLine = lines.splice(-1).join('');
      yield* lines;
    }
    yield unfinishedLine + decoder.decode();
  } finally {
    // A stream that already failed rejects the cancel too; the read's own error is the one to report.
    await reader.cancel().catch(() => undefined);
  }
}

const parseEventLine = <Schema extends z.ZodType>(
  line: string,
  schema: Schema,
  status: number,
): z.infer<Schema> => {
  let event: unknown;
  try {
    event = JSON.parse(line);
  } catch {
    throw createInvalidResponseError(status);
  }
  const parsed = schema.safeParse(event);
  if (!parsed.success) {
    throw createInvalidResponseError(status);
  }
  return parsed.data;
};

/** Yields each line of a newline-delimited JSON response, checked against `schema`, as it arrives. */
export async function* requestEventStream<Schema extends z.ZodType>(
  path: string,
  schema: Schema,
  init?: RequestInit,
): AsyncGenerator<z.infer<Schema>> {
  const response = await sendRequest(path, init);
  if (response.body === null) {
    throw createInvalidResponseError(response.status);
  }
  for await (const line of readLines(response.body)) {
    if (line.trim() !== '') {
      yield parseEventLine(line, schema, response.status);
    }
  }
}

export const requestWithoutContent = async (path: string, init?: RequestInit): Promise<void> => {
  await sendRequest(path, init);
};

export const jsonRequestInit = (method: 'POST' | 'PUT', body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
