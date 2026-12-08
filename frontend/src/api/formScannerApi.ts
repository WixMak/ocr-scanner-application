import { z } from 'zod';
import {
  API_BASE_PATH,
  ApiError,
  createNetworkError,
  jsonRequestInit,
  requestEventStream,
  requestJson,
  requestWithoutContent,
} from './client';
import {
  extractionEventSchema,
  healthStatusSchema,
  templateDraftSchema,
  templateSchema,
  templateSummarySchema,
  type ExtractionProgressEvent,
  type HealthStatus,
  type Template,
  type TemplateDraft,
  type TemplateInput,
  type TemplateSummary,
} from './schemas';

const TEMPLATES_PATH = '/templates';
const EXTRACTION_STREAM_PATH = '/extractions/stream';

export type ExtractionRequest = { templateId: string; file: File };

const toUploadBody = (file: File, extraFields: Record<string, string> = {}): FormData => {
  const body = new FormData();
  body.append('file', file);
  Object.entries(extraFields).forEach(([name, value]) => body.append(name, value));
  return body;
};

export const createTemplateDraft = (file: File): Promise<TemplateDraft> =>
  requestJson(`${TEMPLATES_PATH}/drafts`, templateDraftSchema, {
    method: 'POST',
    body: toUploadBody(file),
  });

export const getDraftImageUrl = (draftId: string, pageIndex: number): string =>
  `${API_BASE_PATH}${TEMPLATES_PATH}/drafts/${encodeURIComponent(draftId)}/pages/${pageIndex}/image`;

export const getTemplateImageUrl = (templateId: string, pageIndex: number): string =>
  `${API_BASE_PATH}${TEMPLATES_PATH}/${encodeURIComponent(templateId)}/pages/${pageIndex}/image`;

export const listTemplates = (): Promise<TemplateSummary[]> =>
  requestJson(TEMPLATES_PATH, z.array(templateSummarySchema));

export const getTemplate = (templateId: string): Promise<Template> =>
  requestJson(`${TEMPLATES_PATH}/${encodeURIComponent(templateId)}`, templateSchema);

export const createTemplate = (draftId: string, input: TemplateInput): Promise<Template> =>
  requestJson(TEMPLATES_PATH, templateSchema, jsonRequestInit('POST', { ...input, draftId }));

export const updateTemplate = (templateId: string, input: TemplateInput): Promise<Template> =>
  requestJson(
    `${TEMPLATES_PATH}/${encodeURIComponent(templateId)}`,
    templateSchema,
    jsonRequestInit('PUT', input),
  );

export const deleteTemplate = (templateId: string): Promise<void> =>
  requestWithoutContent(`${TEMPLATES_PATH}/${encodeURIComponent(templateId)}`, {
    method: 'DELETE',
  });

/**
 * Reports each step as it starts, the pages once lined up, each field as soon as it is read, then
 * the total time. A failure part-way, or a stream that stops before the end, is thrown as an
 * `ApiError`.
 */
export const streamFormExtraction = async (
  { templateId, file }: ExtractionRequest,
  onProgress: (event: ExtractionProgressEvent) => void,
): Promise<void> => {
  const events = requestEventStream(EXTRACTION_STREAM_PATH, extractionEventSchema, {
    method: 'POST',
    body: toUploadBody(file, { templateId }),
  });
  for await (const event of events) {
    if (event.kind === 'failed') {
      throw new ApiError({ ...event.error, status: event.status });
    }
    onProgress(event);
    if (event.kind === 'finished') {
      return;
    }
  }
  throw createNetworkError();
};

export const getHealth = (): Promise<HealthStatus> => requestJson('/health', healthStatusSchema);
