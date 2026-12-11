import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { FileTooLargeError } from '../shared/errors.js';

export const UPLOAD_FIELD_NAME = 'file';

/** Invalid request data, reported with a 422 like any other request the API can't accept. */
export class RequestValidationError extends Error {
  readonly detail: { location: (string | number)[]; message: string }[];

  constructor(issues: z.core.$ZodIssue[]) {
    super('Invalid request');
    this.name = 'RequestValidationError';
    this.detail = issues.map((issue) => ({
      location: issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part)),
      message: issue.message,
    }));
  }
}

export const parseRequest = <Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new RequestValidationError(parsed.error.issues);
  }
  return parsed.data;
};

/** Read an upload into memory, refusing it once it passes `maxBytes`. */
export const readUpload = async (
  chunks: AsyncIterable<Buffer>,
  maxBytes: number,
): Promise<Buffer> => {
  const received: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of chunks) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new FileTooLargeError(maxBytes);
    }
    received.push(chunk);
  }
  return Buffer.concat(received);
};

export type MultipartForm = {
  file: Buffer | null;
  fields: Record<string, string>;
};

/** Collect the uploaded file and the text fields, whichever order the browser sends them in. */
export const readMultipartForm = async (
  request: FastifyRequest,
  maxBytes: number,
): Promise<MultipartForm> => {
  let file: Buffer | null = null;
  const fields: Record<string, string> = {};
  for await (const part of request.parts()) {
    if (part.type === 'field') {
      fields[part.fieldname] = String(part.value);
      continue;
    }
    if (part.fieldname === UPLOAD_FIELD_NAME && file === null) {
      file = await readUpload(part.file, maxBytes);
      continue;
    }
    part.file.resume();
  }
  return { file, fields };
};

export const requireUpload = (form: MultipartForm): Buffer => {
  if (form.file === null) {
    throw new RequestValidationError([
      { code: 'custom', path: [UPLOAD_FIELD_NAME], message: 'Field required', input: undefined },
    ]);
  }
  return form.file;
};

export const pageIndexSchema = z.coerce.number().int().nonnegative();
