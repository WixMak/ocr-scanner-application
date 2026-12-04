import { getSettings, readSettings } from './config.js';

describe('readSettings', () => {
  it('uses the defaults when nothing is set', () => {
    const settings = readSettings({});

    expect(settings).toMatchObject({
      corsOrigins: ['http://localhost:5173', 'http://127.0.0.1:5173'],
      maxUploadBytes: 20 * 1024 * 1024,
      confidenceThreshold: 0.85,
      fieldReadConcurrency: 4,
      showStraighteningPreview: false,
    });
    expect(settings.alignmentWorkerCount).toBeGreaterThanOrEqual(1);
    expect(settings.alignmentWorkerCount).toBeLessThanOrEqual(4);
    expect(settings.dataDir.endsWith('data')).toBe(true);
    expect(settings.paddleModelPath.endsWith('models/paddle/PP-OCRv5_server_rec_infer.onnx')).toBe(true);
    expect(settings.paddleDictionaryPath.endsWith('models/paddle/ppocrv5_dict.txt')).toBe(true);
  });

  it('reads OCR_ environment variables', () => {
    const settings = readSettings({
      OCR_DATA_DIR: '/tmp/forms',
      OCR_CORS_ORIGINS: '["http://example.test"]',
      OCR_MAX_UPLOAD_BYTES: '1024',
      OCR_CONFIDENCE_THRESHOLD: '0.9',
      OCR_FIELD_READ_CONCURRENCY: '2',
      OCR_ALIGNMENT_WORKER_COUNT: '6',
      OCR_SHOW_STRAIGHTENING_PREVIEW: 'true',
    });

    expect(settings).toMatchObject({
      dataDir: '/tmp/forms',
      corsOrigins: ['http://example.test'],
      maxUploadBytes: 1024,
      confidenceThreshold: 0.9,
      fieldReadConcurrency: 2,
      alignmentWorkerCount: 6,
      showStraighteningPreview: true,
    });
  });

  it.each(['Yes', 'on', '1', 'T'])('reads %s as true', (flag) => {
    expect(readSettings({ OCR_SHOW_STRAIGHTENING_PREVIEW: flag }).showStraighteningPreview).toBe(true);
  });

  it.each([
    ['a flag that is not true or false', { OCR_SHOW_STRAIGHTENING_PREVIEW: 'maybe' }],
    ['origins that are not a JSON list', { OCR_CORS_ORIGINS: 'http://example.test' }],
    ['a size that is not a whole number', { OCR_MAX_UPLOAD_BYTES: '1.5' }],
    ['a field read concurrency below one', { OCR_FIELD_READ_CONCURRENCY: '0' }],
  ])('rejects %s', (_description, environment) => {
    expect(() => readSettings(environment)).toThrow();
  });
});

describe('getSettings', () => {
  it('reads the settings once', () => {
    expect(getSettings()).toBe(getSettings());
  });
});
