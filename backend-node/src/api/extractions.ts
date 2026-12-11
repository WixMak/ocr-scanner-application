import { setImmediate as nextEventLoopTurn } from 'node:timers/promises';
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AppError, ERROR_CODES, HTTP_STATUS } from '../shared/errors.js';
import { loadPageImages } from '../pages/page.js';
import type { Raster } from '../shared/raster.js';
import type { ErrorResponse, ExtractionEvent } from '../shared/schemas.js';
import {
  extractFormValues,
  prepareExtraction,
  type ExtractionSources,
} from '../flows/formProcessing.js';
import type { AppDependencies } from './dependencies.js';
import { createEventStream, NDJSON_CONTENT_TYPE, type EventStream } from './eventStream.js';
import { parseRequest, readMultipartForm, requireUpload } from './requests.js';

const extractionFieldsSchema = z.object({
  templateId: z.string(),
});

const INTERNAL_ERROR_RESPONSE: ErrorResponse = {
  code: ERROR_CODES.internalError,
  message: 'Internal Server Error',
};

type ExtractionRequest = {
  pageImages: Raster[];
  sources: ExtractionSources;
};

export const registerExtractionRoutes = (
  app: FastifyInstance,
  { settings, store, reader, fieldAligner, boxClassifier }: AppDependencies,
): void => {
  const readExtractionRequest = async (request: FastifyRequest): Promise<ExtractionRequest> => {
    const form = await readMultipartForm(request, settings.maxUploadBytes);
    const { templateId } = parseRequest(extractionFieldsSchema, form.fields);
    const template = await store.get(templateId);
    const pageImages = await loadPageImages(requireUpload(form));
    return {
      pageImages,
      sources: {
        template,
        blankPages: await store.loadBlankPages(template),
        reader,
        fieldReadConcurrency: settings.fieldReadConcurrency,
        fieldAligner,
        shouldShowStraighteningPreview: settings.showStraighteningPreview,
        boxClassifier,
      },
    };
  };

  app.post('/api/extractions', async (request) => {
    const { pageImages, sources } = await readExtractionRequest(request);
    return extractFormValues(pageImages, sources);
  });

  // An upload that cannot be read is still an HTTP error. The stream starts before the scan is
  // straightened, so its steps can be shown; a scan that cannot be used then ends it as failed.
  app.post('/api/extractions/stream', async (request, reply) => {
    const { pageImages, sources } = await readExtractionRequest(request);
    const events = createEventStream<ExtractionEvent>();
    void streamExtraction({ pageImages, sources }, events, request.log);
    return reply.type(NDJSON_CONTENT_TYPE).send(events.stream);
  });
};

const streamExtraction = async (
  { pageImages, sources }: ExtractionRequest,
  events: EventStream<ExtractionEvent>,
  log: FastifyBaseLogger,
): Promise<void> => {
  try {
    // Each step blocks the event loop while it runs, so the step is let out to the client first.
    const extraction = await prepareExtraction(pageImages, {
      ...sources,
      onStep: async (step) => {
        events.send({ kind: 'step', step });
        await nextEventLoopTurn();
      },
    });
    events.send({
      kind: 'started',
      templateId: sources.template.id,
      templateName: sources.template.name,
      pages: extraction.pages,
      fields: extraction.fields,
    });
    const result = await extraction.readFields((field) => events.send({ kind: 'field', field }));
    events.send({ kind: 'finished', durationMs: result.durationMs });
  } catch (error) {
    events.send(toFailedEvent(error, log));
  } finally {
    events.close();
  }
};

const toFailedEvent = (error: unknown, log: FastifyBaseLogger): ExtractionEvent => {
  if (error instanceof AppError) {
    return { kind: 'failed', status: error.status, error: error.toResponse() };
  }
  log.error(error);
  return { kind: 'failed', status: HTTP_STATUS.internalServerError, error: INTERNAL_ERROR_RESPONSE };
};
