import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { readUpload } from '../api/requests.js';
import { readSettings } from './config.js';
import { PaddleModelUnavailableError } from '../shared/errors.js';
import { inProcessFieldAligner } from '../fields/fieldAlignmentPool.js';
import type { FieldValueReader } from '../reading/types.js';
import type { BlankFormFieldDetector } from '../templates/fieldDetection.js';
import type { TemplateDraft } from '../shared/schemas.js';
import { FAKE_WRITTEN_BOX_CHECK } from '../test/fakes.js';
import { addPageMarks, encodeImage, makeBlankForm, writeOnForm } from '../test/forms.js';
import { makePdfOf } from '../test/pdf.js';
import {
  createTempDataDir,
  createTestApp,
  createTestDependencies,
} from '../test/testApp.js';

type Upload = { name: string; content: Buffer; type: string };

const toMultipart = async (upload: Upload, fields: Record<string, string> = {}) => {
  const form = new FormData();
  const file = new Blob([new Uint8Array(upload.content)], { type: upload.type });
  form.append('file', file, upload.name);
  Object.entries(fields).forEach(([name, value]) => form.append(name, value));
  const request = new Request('http://form.test', { method: 'POST', body: form });
  return {
    payload: Buffer.from(await request.arrayBuffer()),
    headers: { 'content-type': request.headers.get('content-type') ?? '' },
  };
};

let dataDir: { dataDir: string; cleanUp: () => void };
let app: FastifyInstance;

const startApp = async (overrides: Parameters<typeof createTestDependencies>[1] = {}) => {
  app = await createTestApp(createTestDependencies(dataDir.dataDir, overrides));
};

beforeEach(async () => {
  dataDir = createTempDataDir();
  await startApp();
});

afterEach(async () => {
  await app.close();
  dataDir.cleanUp();
});

const post = async (url: string, upload: Upload, fields?: Record<string, string>) =>
  app.inject({ method: 'POST', url, ...(await toMultipart(upload, fields)) });

const pngUpload = async (name = 'blank.png', page = makeBlankForm()): Promise<Upload> => ({
  name,
  content: await encodeImage(page),
  type: 'image/png',
});

const uploadBlankForm = async (upload?: Upload): Promise<TemplateDraft> => {
  const response = await post('/api/templates/drafts', upload ?? (await pngUpload()));
  expect(response.statusCode).toBe(200);
  return response.json();
};

const saveTemplate = async (draft: TemplateDraft, name = 'Enrolment') => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/templates',
    payload: { name, draftId: draft.draftId, fields: draft.fields },
  });
  expect(response.statusCode).toBe(201);
  return response.json();
};

describe('template routes', () => {
  it('takes a template through its whole lifecycle', async () => {
    const draft = await uploadBlankForm();
    expect(draft.fields[0]).toMatchObject({ key: 'name', fieldType: 'text' });
    const draftImage = await app.inject(`/api/templates/drafts/${draft.draftId}/pages/0/image`);
    expect(draftImage.headers['content-type']).toBe('image/png');

    const template = await saveTemplate(draft);
    const listed = await app.inject('/api/templates');
    expect(listed.json()[0].fieldCount).toBe(1);
    expect((await app.inject(`/api/templates/${template.id}`)).json().name).toBe('Enrolment');
    const image = await app.inject(`/api/templates/${template.id}/pages/0/image`);
    expect(image.statusCode).toBe(200);

    const renamed = await app.inject({
      method: 'PUT',
      url: `/api/templates/${template.id}`,
      payload: { name: 'Renamed', fields: template.fields },
    });
    expect(renamed.json().name).toBe('Renamed');

    const deleted = await app.inject({ method: 'DELETE', url: `/api/templates/${template.id}` });
    expect(deleted.statusCode).toBe(204);
    const missing = await app.inject(`/api/templates/${template.id}`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json().code).toBe('template_not_found');
  });

  it('makes a multi-page PDF a multi-page template', async () => {
    const blankForm = makeBlankForm();
    const pdf = await makePdfOf([blankForm, blankForm]);

    const draft = await uploadBlankForm({
      name: 'blank.pdf',
      content: pdf,
      type: 'application/pdf',
    });
    const template = await saveTemplate(draft);

    expect(draft.fields.map((field) => field.pageIndex)).toEqual([0, 1]);
    expect(template.pages).toHaveLength(2);
    const secondPage = await app.inject(`/api/templates/${template.id}/pages/1/image`);
    expect(secondPage.statusCode).toBe(200);
    const missingPage = await app.inject(`/api/templates/${template.id}/pages/2/image`);
    expect(missingPage.statusCode).toBe(404);
  });

  it('rejects a negative page index', async () => {
    const template = await saveTemplate(await uploadBlankForm());

    const response = await app.inject(`/api/templates/${template.id}/pages/-1/image`);

    expect(response.statusCode).toBe(422);
  });

  it('rejects an unreadable upload', async () => {
    const response = await post('/api/templates/drafts', {
      name: 'notes.txt',
      content: Buffer.from('hello'),
      type: 'text/plain',
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({
      code: 'unsupported_file',
      message: 'The file is not a readable image or PDF.',
    });
  });

  it('rejects an oversized upload', async () => {
    const { settings } = createTestDependencies(dataDir.dataDir);
    const oversized = Buffer.concat([
      Buffer.from('\x89PNG', 'latin1'),
      Buffer.alloc(settings.maxUploadBytes, '0'),
    ]);

    const response = await post('/api/templates/drafts', {
      name: 'big.png',
      content: oversized,
      type: 'image/png',
    });

    expect(response.statusCode).toBe(413);
    expect(response.json().code).toBe('file_too_large');
  });

  it('rejects a draft upload without a file', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/templates/drafts',
      payload: { notAFile: true },
    });

    expect(response.statusCode).toBe(422);
  });

  it('rejects a field outside the image', async () => {
    const draft = await uploadBlankForm();
    const [field] = draft.fields;
    if (field === undefined) {
      throw new Error('No field detected');
    }
    const outside = { ...field, box: { ...field.box, x: makeBlankForm().width } };

    const response = await app.inject({
      method: 'POST',
      url: '/api/templates',
      payload: { name: 'Bad', draftId: draft.draftId, fields: [outside] },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().code).toBe('field_outside_image');
  });

  it('rejects a template with invalid fields', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/templates',
      payload: { name: '', draftId: 'x', fields: [] },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().detail[0].location).toEqual(['name']);
  });

  it('rejects a request body that is not JSON', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/templates',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });

    expect(response.statusCode).toBe(422);
  });

  it('reports field detection being down as service unavailable', async () => {
    const unavailableDetector: BlankFormFieldDetector = {
      detectFields: () => {
        throw new PaddleModelUnavailableError('/models/rec.onnx');
      },
    };
    await app.close();
    await startApp({ detector: unavailableDetector });

    const response = await post('/api/templates/drafts', await pngUpload());

    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe('ocr_engine_unavailable');
  });

  it('hides the details of an unexpected error', async () => {
    const brokenDetector: BlankFormFieldDetector = {
      detectFields: () => {
        throw new Error('internal detail');
      },
    };
    await app.close();
    await startApp({ detector: brokenDetector });

    const response = await post('/api/templates/drafts', await pngUpload());

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ detail: 'Internal Server Error' });
  });
});

describe('extraction route', () => {
  it('returns the values and a preview', async () => {
    const template = await saveTemplate(await uploadBlankForm());
    const filled = await encodeImage(writeOnForm(makeBlankForm(), 'Chan'), 'jpeg');

    const response = await post(
      '/api/extractions',
      { name: 'filled.jpg', content: filled, type: 'image/jpeg' },
      { templateId: template.id },
    );

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.values).toEqual({ name: 'Chan Tai Man' });
    expect(body.fields[0]).toMatchObject({
      status: 'confirmed',
      pageIndex: 0,
      readDurationMs: 1200,
    });
    expect(body.durationMs).toBeGreaterThanOrEqual(0);
    expect(body.pages).toHaveLength(1);
    expect(body.pages[0].isAligned).toBe(true);
    expect(body.pages[0].imageDataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('leaves out the straightening preview unless the setting is on', async () => {
    const template = await saveTemplate(await uploadBlankForm());

    const response = await post('/api/extractions', await pngUpload('filled.png'), {
      templateId: template.id,
    });

    expect(response.json().pages[0]).not.toHaveProperty('straighteningPreview');
  });

  it('includes each page before and after straightening when the preview setting is on', async () => {
    await app.close();
    await startApp({
      settings: readSettings({
        OCR_DATA_DIR: dataDir.dataDir,
        OCR_SHOW_STRAIGHTENING_PREVIEW: 'true',
      }),
    });
    const template = await saveTemplate(await uploadBlankForm());

    const response = await post('/api/extractions', await pngUpload('filled.png'), {
      templateId: template.id,
    });

    expect(response.json().pages[0].straighteningPreview).toEqual({
      uploadedImageDataUrl: expect.stringMatching(/^data:image\/jpeg;base64,/),
      straightenedImageDataUrl: expect.stringMatching(/^data:image\/jpeg;base64,/),
      tiltDegrees: 0,
    });
  });

  it('names the page a scan is missing', async () => {
    const blankForm = makeBlankForm();
    const pages = [addPageMarks(blankForm, 1), addPageMarks(blankForm, 2)];
    const pdf = await makePdfOf(pages);
    const template = await saveTemplate(
      await uploadBlankForm({ name: 'blank.pdf', content: pdf, type: 'application/pdf' }),
    );

    const response = await post('/api/extractions', await pngUpload('filled.png', pages[1]), {
      templateId: template.id,
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'missing_form_pages', pageNumbers: [1] });
  });

  it('reports an unknown template as not found', async () => {
    const response = await post('/api/extractions', await pngUpload('filled.png'), {
      templateId: 'f'.repeat(32),
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'template_not_found', message: 'Template not found.' });
  });

  it('rejects a draft whose upload is not in the file field', async () => {
    const form = new FormData();
    const image = new Uint8Array(await encodeImage(makeBlankForm()));
    form.append('notes', new Blob([image]), 'blank.png');
    const request = new Request('http://form.test', { method: 'POST', body: form });

    const response = await app.inject({
      method: 'POST',
      url: '/api/templates/drafts',
      payload: Buffer.from(await request.arrayBuffer()),
      headers: { 'content-type': request.headers.get('content-type') ?? '' },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().detail[0].location).toEqual(['file']);
  });

  it('rejects an extraction without a template id', async () => {
    const response = await post('/api/extractions', await pngUpload('filled.png'));

    expect(response.statusCode).toBe(422);
  });

  it('reports an engine failure as service unavailable', async () => {
    const template = await saveTemplate(await uploadBlankForm());
    const unavailableReader: FieldValueReader = {
      readField: async () => {
        throw new PaddleModelUnavailableError('/models/rec.onnx');
      },
    };
    await app.close();
    await startApp({ reader: unavailableReader });

    const response = await post(
      '/api/extractions',
      await pngUpload('filled.png', writeOnForm(makeBlankForm(), 'Lee')),
      { templateId: template.id },
    );

    expect(response.statusCode).toBe(503);
    expect(response.json().code).toBe('ocr_engine_unavailable');
  });
});

describe('extraction stream route', () => {
  const STREAM_URL = '/api/extractions/stream';

  const readEvents = (body: string): unknown[] =>
    body
      .split('\n')
      .filter((line) => line !== '')
      .map((line): unknown => JSON.parse(line));

  const isStepEvent = (event: unknown): boolean =>
    typeof event === 'object' && event !== null && 'kind' in event && event.kind === 'step';

  const readEventsBesideSteps = (body: string): unknown[] =>
    readEvents(body).filter((event) => !isStepEvent(event));

  const startAppWithReader = async (reader: FieldValueReader) => {
    await app.close();
    await startApp({ reader });
  };

  it('sends the pages and the fields to read, then each value, then the total time', async () => {
    const template = await saveTemplate(await uploadBlankForm());

    const response = await post(
      STREAM_URL,
      await pngUpload('filled.png', writeOnForm(makeBlankForm(), 'Chan')),
      { templateId: template.id },
    );

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/x-ndjson');
    const [started, fieldRead, finished, ...rest] = readEventsBesideSteps(response.body);
    expect(rest).toEqual([]);
    expect(started).toMatchObject({
      kind: 'started',
      templateId: template.id,
      templateName: 'Enrolment',
      pages: [{ pageIndex: 0, isAligned: true }],
      fields: [{ key: 'name', pageIndex: 0 }],
    });
    expect(started).not.toHaveProperty('fields.0.value');
    expect(fieldRead).toMatchObject({
      kind: 'field',
      field: {
        key: 'name',
        value: 'Chan Tai Man',
        status: 'confirmed',
        boxCheck: FAKE_WRITTEN_BOX_CHECK,
      },
    });
    expect(finished).toEqual({ kind: 'finished', durationMs: expect.any(Number) });
  });

  it('tells each step as it starts, before the fields to read and before reading them', async () => {
    const template = await saveTemplate(await uploadBlankForm());

    const response = await post(
      STREAM_URL,
      await pngUpload('filled.png', writeOnForm(makeBlankForm(), 'Chan')),
      { templateId: template.id },
    );

    const [straightening, matchingPages, liningUp, started, checkingBoxes, readingFields] =
      readEvents(response.body);
    expect([straightening, matchingPages, liningUp]).toEqual([
      { kind: 'step', step: 'straightening' },
      { kind: 'step', step: 'matchingPages' },
      { kind: 'step', step: 'liningUp' },
    ]);
    expect(started).toMatchObject({ kind: 'started' });
    expect([checkingBoxes, readingFields]).toEqual([
      { kind: 'step', step: 'checkingBoxes' },
      { kind: 'step', step: 'readingFields' },
    ]);
  });

  it('ends the stream as failed when the scan is missing a form page', async () => {
    const blankForm = makeBlankForm();
    const pages = [addPageMarks(blankForm, 1), addPageMarks(blankForm, 2)];
    const template = await saveTemplate(
      await uploadBlankForm({
        name: 'blank.pdf',
        content: await makePdfOf(pages),
        type: 'application/pdf',
      }),
    );

    const response = await post(STREAM_URL, await pngUpload('filled.png', pages[1]), {
      templateId: template.id,
    });

    expect(response.statusCode).toBe(200);
    expect(readEventsBesideSteps(response.body)).toEqual([
      {
        kind: 'failed',
        status: 422,
        error: expect.objectContaining({ code: 'missing_form_pages', pageNumbers: [1] }),
      },
    ]);
  });

  it('ends the stream with the reason when the model stops working part-way', async () => {
    const template = await saveTemplate(await uploadBlankForm());
    await startAppWithReader({
      readField: async () => {
        throw new PaddleModelUnavailableError('/models/rec.onnx');
      },
    });

    const response = await post(
      STREAM_URL,
      await pngUpload('filled.png', writeOnForm(makeBlankForm(), 'Lee')),
      { templateId: template.id },
    );

    expect(response.statusCode).toBe(200);
    expect(readEventsBesideSteps(response.body)).toEqual([
      expect.objectContaining({ kind: 'started' }),
      {
        kind: 'failed',
        status: 503,
        error: {
          code: 'ocr_engine_unavailable',
          message: expect.stringContaining('/models/rec.onnx'),
        },
      },
    ]);
  });

  it('keeps the details of an unexpected failure out of the stream', async () => {
    const template = await saveTemplate(await uploadBlankForm());
    await startAppWithReader({
      readField: async () => {
        throw new Error('secret internal detail');
      },
    });

    const response = await post(
      STREAM_URL,
      await pngUpload('filled.png', writeOnForm(makeBlankForm(), 'Lee')),
      { templateId: template.id },
    );

    expect(readEvents(response.body).at(-1)).toEqual({
      kind: 'failed',
      status: 500,
      error: { code: 'internal_error', message: 'Internal Server Error' },
    });
  });
});

describe('health route', () => {
  it('reports a reading model that cannot be loaded', async () => {
    const body = (await app.inject('/api/health')).json();

    expect(body).toEqual({
      readingModel: { model: 'PP-OCRv6_medium_rec.onnx', isAvailable: false },
    });
  });

  it('reports a reading model that loads', async () => {
    await app.close();
    await startApp({ isReadingModelReady: async () => true });

    const body = (await app.inject('/api/health')).json();

    expect(body.readingModel.isAvailable).toBe(true);
  });
});

describe('readUpload', () => {
  it('accepts a file exactly at the limit', async () => {
    expect(await readUpload(Readable.from([Buffer.from('1234')]), 4)).toEqual(Buffer.from('1234'));
  });

  it('refuses a file past the limit', async () => {
    await expect(readUpload(Readable.from([Buffer.from('12345')]), 4)).rejects.toMatchObject({
      code: 'file_too_large',
    });
  });
});

describe('app shutdown', () => {
  it('closes the field aligner, so its worker threads stop', async () => {
    let closeCount = 0;
    await app.close();
    await startApp({
      fieldAligner: {
        ...inProcessFieldAligner,
        close: async () => {
          closeCount += 1;
        },
      },
    });

    await app.close();

    expect(closeCount).toBe(1);
  });
});
