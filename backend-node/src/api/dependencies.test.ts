import { readSettings } from '../config.js';
import { createRaster } from '../imaging/raster.js';
import { PADDLE_ENGINE_NAME, type PaddleRecognizer } from '../ocr/paddleRecognition.js';
import { createTempDataDir } from '../test/testApp.js';
import {
  createDefaultDependencies,
  createFieldValueReader,
  createPaddleEngine,
  createReadingModelCheck,
} from './dependencies.js';

const CROP = createRaster(40, 20, 3, 255);

const recognizerReadingSeven: PaddleRecognizer = {
  characters: ['', '7'],
  model: {
    classify: async () => ({ values: new Float32Array([0.1, 0.9]), stepCount: 1, classCount: 2 }),
  },
};

const failToLoad = async (): Promise<PaddleRecognizer> => {
  throw new Error('no such file');
};

describe('createPaddleEngine', () => {
  it('loads the PaddleOCR model and dictionary named in the settings', async () => {
    const requestedPaths: unknown[] = [];
    const settings = readSettings({
      OCR_PADDLE_MODEL_PATH: '/tuned/rec.onnx',
      OCR_PADDLE_DICTIONARY_PATH: '/tuned/dict.txt',
    });
    const engine = createPaddleEngine(settings, async (paths) => {
      requestedPaths.push(paths);
      return recognizerReadingSeven;
    });

    const reading = await engine.read(CROP);

    expect(reading).toMatchObject({ engine: PADDLE_ENGINE_NAME, text: '7' });
    expect(requestedPaths).toEqual([{ modelPath: '/tuned/rec.onnx', dictionaryPath: '/tuned/dict.txt' }]);
  });
});

describe('createFieldValueReader', () => {
  it('reads a field once with the PaddleOCR model', async () => {
    const reader = createFieldValueReader(readSettings({}), async () => recognizerReadingSeven);

    const reading = await reader.readField(CROP, 'number');

    expect(reading).toMatchObject({ value: '7', status: 'confirmed' });
    expect(reading.readings.map((engineReading) => engineReading.engine)).toEqual([PADDLE_ENGINE_NAME]);
  });

  it('reports a model that cannot be loaded as unavailable', async () => {
    const reader = createFieldValueReader(readSettings({}), failToLoad);

    await expect(reader.readField(CROP, 'text')).rejects.toMatchObject({
      code: 'ocr_engine_unavailable',
    });
  });
});

describe('createReadingModelCheck', () => {
  it('says the model is ready when it loads', async () => {
    const isReadingModelReady = createReadingModelCheck(
      readSettings({}),
      async () => recognizerReadingSeven,
    );

    expect(await isReadingModelReady()).toBe(true);
  });

  it('says the model is not ready when it cannot be loaded', async () => {
    const isReadingModelReady = createReadingModelCheck(readSettings({}), failToLoad);

    expect(await isReadingModelReady()).toBe(false);
  });
});

describe('createDefaultDependencies', () => {
  it('stores templates in the configured data folder', async () => {
    const { dataDir, cleanUp } = createTempDataDir();
    try {
      const dependencies = createDefaultDependencies(readSettings({ OCR_DATA_DIR: dataDir }));

      expect(await dependencies.store.listSummaries()).toEqual([]);
      expect(dependencies.printedTextReader.name).toBe(PADDLE_ENGINE_NAME);
      expect(dependencies.detector.detectFields).toEqual(expect.any(Function));
      await dependencies.fieldAligner.close();
    } finally {
      cleanUp();
    }
  });
});
