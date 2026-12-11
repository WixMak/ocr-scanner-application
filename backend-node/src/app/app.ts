import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { registerExtractionRoutes } from '../api/extractions.js';
import { registerHealthRoutes } from '../api/health.js';
import { RequestValidationError } from '../api/requests.js';
import { registerTemplateRoutes } from '../api/templates.js';
import type { AppDependencies } from '../api/dependencies.js';
import { AppError, HTTP_STATUS } from '../shared/errors.js';

const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'DELETE'];
const ALLOWED_HEADERS = ['Content-Type'];
const SERVER_ERROR_STATUS = 500;
// FastAPI reported malformed or wrongly typed request bodies as 422, and the frontend expects that.
const REQUEST_SHAPE_ERROR_STATUSES = new Set([400, 406, 415]);

type AppOptions = {
  isLoggingEnabled?: boolean;
};

type ClientError = FastifyError & { statusCode: number };

const isClientError = (error: unknown): error is ClientError =>
  error instanceof Error &&
  'statusCode' in error &&
  typeof error.statusCode === 'number' &&
  error.statusCode < SERVER_ERROR_STATUS;

const toClientErrorStatus = (statusCode: number): number =>
  REQUEST_SHAPE_ERROR_STATUSES.has(statusCode) ? HTTP_STATUS.unprocessableEntity : statusCode;

export const createApp = async (
  dependencies: AppDependencies,
  { isLoggingEnabled = false }: AppOptions = {},
): Promise<FastifyInstance> => {
  const app = Fastify({
    logger: isLoggingEnabled,
    bodyLimit: dependencies.settings.maxUploadBytes,
  });
  await app.register(cors, {
    origin: dependencies.settings.corsOrigins,
    methods: ALLOWED_METHODS,
    allowedHeaders: ALLOWED_HEADERS,
  });
  // Uploads are size-checked while they are read, so the multipart parser itself never cuts them.
  await app.register(multipart, {
    limits: { fileSize: dependencies.settings.maxUploadBytes + 1 },
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return reply.status(error.status).send(error.toResponse());
    }
    if (error instanceof RequestValidationError) {
      return reply.status(HTTP_STATUS.unprocessableEntity).send({ detail: error.detail });
    }
    if (isClientError(error)) {
      return reply.status(toClientErrorStatus(error.statusCode)).send({ detail: error.message });
    }
    request.log.error(error);
    return reply.status(SERVER_ERROR_STATUS).send({ detail: 'Internal Server Error' });
  });

  app.addHook('onClose', () => dependencies.fieldAligner.close());

  registerTemplateRoutes(app, dependencies);
  registerExtractionRoutes(app, dependencies);
  registerHealthRoutes(app, dependencies);
  return app;
};
