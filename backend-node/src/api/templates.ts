import { createReadStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HTTP_STATUS } from '../shared/errors.js';
import { loadPageImages } from '../pages/page.js';
import { templateCreateSchema, templateUpdateSchema } from '../shared/schemas.js';
import { buildTemplateDraft } from '../flows/formProcessing.js';
import type { AppDependencies } from './dependencies.js';
import { pageIndexSchema, parseRequest, readMultipartForm, requireUpload } from './requests.js';

const PNG_CONTENT_TYPE = 'image/png';

const draftImageParamsSchema = z.object({ draftId: z.string(), pageIndex: pageIndexSchema });
const templateParamsSchema = z.object({ templateId: z.string() });
const templateImageParamsSchema = templateParamsSchema.extend({ pageIndex: pageIndexSchema });

export const registerTemplateRoutes = (
  app: FastifyInstance,
  { settings, store, detector, printedTextReader }: AppDependencies,
): void => {
  app.post('/api/templates/drafts', async (request) => {
    const form = await readMultipartForm(request, settings.maxUploadBytes);
    const pageImages = await loadPageImages(requireUpload(form));
    return buildTemplateDraft(pageImages, { detector, printedTextReader, store });
  });

  app.get('/api/templates/drafts/:draftId/pages/:pageIndex/image', async (request, reply) => {
    const { draftId, pageIndex } = parseRequest(draftImageParamsSchema, request.params);
    const path = store.draftImagePath(draftId, pageIndex);
    return reply.type(PNG_CONTENT_TYPE).send(createReadStream(path));
  });

  app.post('/api/templates', async (request, reply) => {
    const template = await store.create(parseRequest(templateCreateSchema, request.body));
    return reply.status(HTTP_STATUS.created).send(template);
  });

  app.get('/api/templates', async () => store.listSummaries());

  app.get('/api/templates/:templateId', async (request) => {
    const { templateId } = parseRequest(templateParamsSchema, request.params);
    return store.get(templateId);
  });

  app.put('/api/templates/:templateId', async (request) => {
    const { templateId } = parseRequest(templateParamsSchema, request.params);
    return store.update(templateId, parseRequest(templateUpdateSchema, request.body));
  });

  app.delete('/api/templates/:templateId', async (request, reply) => {
    const { templateId } = parseRequest(templateParamsSchema, request.params);
    await store.delete(templateId);
    return reply.status(HTTP_STATUS.noContent).send();
  });

  app.get('/api/templates/:templateId/pages/:pageIndex/image', async (request, reply) => {
    const { templateId, pageIndex } = parseRequest(templateImageParamsSchema, request.params);
    const path = store.imagePath(templateId, pageIndex);
    return reply.type(PNG_CONTENT_TYPE).send(createReadStream(path));
  });
};
