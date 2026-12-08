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
    expect(settings.paddleModelPath.endsWith('models/paddle/PP-OCRv6_medium_rec.onnx')).toBe(true);
    expect(settings.paddleDictionaryPath.endsWith('models/paddle/ppocrv6_dict.txt')).toBe(true);
    expect(settings.boxClassifierModelDir.endsWith('models/box-classifier')).toBe(true);
    expect(settings.combOmlxUrl).toBeUndefined();
    expect(settings.combOmlxModel).toBeUndefined();
    expect(settings.combOmlxApiKey).toBeUndefined();
  });

  it('reads the oMLX server, comb model and API key', () => {
    const settings = readSettings({
      OCR_COMB_OMLX_URL: 'http://127.0.0.1:8765',
      OCR_COMB_OMLX_MODEL: 'paddleocr-vl-empf-2026-12-07.1',
      OCR_COMB_OMLX_API_KEY: 'test-key',
    });

    expect(settings).toMatchObject({
      combOmlxUrl: 'http://127.0.0.1:8765',
      combOmlxModel: 'paddleocr-vl-empf-2026-12-07.1',
      combOmlxApiKey: 'test-key',
    });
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

  it('reads the process environment when no environment is given', () => {
    process.env.OCR_CONFIDENCE_THRESHOLD = '0.7';

    try {
      expect(readSettings().confidenceThreshold).toBe(0.7);
    } finally {
      delete process.env.OCR_CONFIDENCE_THRESHOLD;
    }
  });

  it.each(['Yes', 'on', '1', 'T'])('reads %s as true', (flag) => {
    expect(readSettings({ OCR_SHOW_STRAIGHTENING_PREVIEW: flag }).showStraighteningPreview).toBe(true);
  });

  it.each([
    ['a flag that is not true or false', { OCR_SHOW_STRAIGHTENING_PREVIEW: 'maybe' }],
    ['origins that are not a JSON list', { OCR_CORS_ORIGINS: 'http://example.test' }],
    ['a size that is not a whole number', { OCR_MAX_UPLOAD_BYTES: '1.5' }],
    ['a field read concurrency below one', { OCR_FIELD_READ_CONCURRENCY: '0' }],
    ['an oMLX server without its comb model', { OCR_COMB_OMLX_URL: 'http://127.0.0.1:8765' }],
    ['a comb model without its oMLX server', { OCR_COMB_OMLX_MODEL: 'paddleocr-vl-empf' }],
    [
      'an oMLX server that is not a URL',
      { OCR_COMB_OMLX_URL: '127.0.0.1:8765', OCR_COMB_OMLX_MODEL: 'paddleocr-vl-empf' },
    ],
  ])('rejects %s', (_description, environment) => {
    expect(() => readSettings(environment)).toThrow();
  });
});

describe('getSettings', () => {
  it('reads the settings once', () => {
    expect(getSettings()).toBe(getSettings());
  });
});
