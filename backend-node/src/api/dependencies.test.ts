import { jest } from '@jest/globals';
import { readSettings } from '../app/config.js';
import { createRaster } from '../shared/raster.js';
import { OMLX_COMB_ENGINE_NAME } from '../reading/omlxRecognition.js';
import type { DetectionModel } from '../reading/paddleDetection.js';
import {
  PADDLE_ENGINE_NAME,
  type PaddleModelPaths,
  type PaddleRecognizer,
} from '../reading/paddleRecognition.js';
import { createTempDataDir } from '../test/testApp.js';
import {
  createDefaultDependencies,
  createFieldValueReader,
  createPaddleEngine,
  createReadingEngines,
  createReadingModelCheck,
  createValuePaddleEngine,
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

// Field value readers are given this, so no test loads a real detection model from the default path.
const noDetector = async (): Promise<DetectionModel> => {
  throw new Error('no such file');
};

const MAIN_MODEL_PATHS: PaddleModelPaths = {
  modelPath: '/main/rec.onnx',
  dictionaryPath: '/main/dict.txt',
};
const MAIN_MODEL_SETTINGS = {
  OCR_PADDLE_MODEL_PATH: MAIN_MODEL_PATHS.modelPath,
  OCR_PADDLE_DICTIONARY_PATH: MAIN_MODEL_PATHS.dictionaryPath,
};
const COMB_MODEL_SETTINGS = {
  ...MAIN_MODEL_SETTINGS,
  OCR_COMB_OMLX_URL: 'http://127.0.0.1:8765',
  OCR_COMB_OMLX_MODEL: 'paddleocr-vl-empf-2026-12-07.1',
};

const answerCombReads = () =>
  jest.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: '024' }, logprobs: { content: [{ logprob: -0.01 }] } }],
        }),
      ),
  );

afterEach(() => {
  jest.restoreAllMocks();
});

const recordRequestedPaths = () => {
  const requestedPaths: PaddleModelPaths[] = [];
  const loadRecognizer = async (paths: PaddleModelPaths): Promise<PaddleRecognizer> => {
    requestedPaths.push(paths);
    return recognizerReadingSeven;
  };
  return { requestedPaths, loadRecognizer };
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

/** Records the detection model paths asked for; finds no text, so every crop is read whole. */
const recordDetectorPaths = () => {
  const detectorPaths: string[] = [];
  const loadDetector = async (modelPath: string): Promise<DetectionModel> => {
    detectorPaths.push(modelPath);
    return {
      findText: async ({ height, width }) => ({
        values: new Float32Array(height * width),
        height,
        width,
      }),
    };
  };
  return { detectorPaths, loadDetector };
};

describe('createValuePaddleEngine', () => {
  it('finds the lines of writing with the detection model named in the settings', async () => {
    const { detectorPaths, loadDetector } = recordDetectorPaths();
    const settings = readSettings({ OCR_PADDLE_DETECTION_MODEL_PATH: '/tuned/det.onnx' });
    const engine = createValuePaddleEngine(settings, async () => recognizerReadingSeven, loadDetector);

    const reading = await engine.read(CROP);

    expect(reading).toMatchObject({ engine: PADDLE_ENGINE_NAME, text: '7' });
    expect(detectorPaths).toEqual(['/tuned/det.onnx']);
  });

  it('reads printed labels without the detection model', async () => {
    const { detectorPaths } = recordDetectorPaths();

    await createPaddleEngine(readSettings({}), async () => recognizerReadingSeven).read(CROP);

    expect(detectorPaths).toEqual([]);
  });
});

describe('createFieldValueReader', () => {
  it('reads field values with the detection model too', async () => {
    const { detectorPaths, loadDetector } = recordDetectorPaths();
    const settings = readSettings({ OCR_PADDLE_DETECTION_MODEL_PATH: '/tuned/det.onnx' });
    const reader = createFieldValueReader(settings, async () => recognizerReadingSeven, loadDetector);

    await reader.readField(CROP, 'text');

    expect(detectorPaths).toEqual(['/tuned/det.onnx']);
  });


  it('reads a field once with the PaddleOCR model', async () => {
    const reader = createFieldValueReader(readSettings({}), async () => recognizerReadingSeven, noDetector);

    const reading = await reader.readField(CROP, 'number');

    expect(reading).toMatchObject({ value: '7', status: 'confirmed' });
    expect(reading.readings.map((engineReading) => engineReading.engine)).toEqual([PADDLE_ENGINE_NAME]);
  });

  it('reports a model that cannot be loaded as unavailable', async () => {
    const reader = createFieldValueReader(readSettings({}), failToLoad, noDetector);

    await expect(reader.readField(CROP, 'text')).rejects.toMatchObject({
      code: 'ocr_engine_unavailable',
    });
  });

  it('reads a comb field with the main model while no comb model is set', async () => {
    const { requestedPaths, loadRecognizer } = recordRequestedPaths();
    const reader = createFieldValueReader(readSettings(MAIN_MODEL_SETTINGS), loadRecognizer, noDetector);

    const reading = await reader.readField(CROP, 'number', { isCombField: true });

    expect(reading.readings.map((engineReading) => engineReading.engine)).toEqual([PADDLE_ENGINE_NAME]);
    expect(requestedPaths).toEqual([MAIN_MODEL_PATHS]);
  });

  it('reads a comb field with the oMLX comb model and any other field with the main model', async () => {
    const fetchSpy = answerCombReads();
    const { requestedPaths, loadRecognizer } = recordRequestedPaths();
    const reader = createFieldValueReader(readSettings(COMB_MODEL_SETTINGS), loadRecognizer, noDetector);

    const combReading = await reader.readField(CROP, 'number', { isCombField: true });
    const otherReading = await reader.readField(CROP, 'text', { isCombField: false });

    expect(combReading).toMatchObject({ value: '024', status: 'confirmed' });
    expect(combReading.readings.map((engineReading) => engineReading.engine)).toEqual([
      OMLX_COMB_ENGINE_NAME,
    ]);
    expect(otherReading.readings.map((engineReading) => engineReading.engine)).toEqual([
      PADDLE_ENGINE_NAME,
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(requestedPaths).toEqual([MAIN_MODEL_PATHS]);
  });
});

describe('createReadingEngines', () => {
  it('warms up only the main model while no comb model is set', () => {
    const engines = createReadingEngines(readSettings({}));

    expect(engines.map((engine) => engine.name)).toEqual([PADDLE_ENGINE_NAME]);
  });

  it('warms up the oMLX comb model too once it is set', async () => {
    const fetchSpy = answerCombReads();
    const { requestedPaths, loadRecognizer } = recordRequestedPaths();
    const engines = createReadingEngines(readSettings(COMB_MODEL_SETTINGS), loadRecognizer, noDetector);

    await Promise.all(engines.map((engine) => engine.read(CROP)));

    expect(engines.map((engine) => engine.name)).toEqual([PADDLE_ENGINE_NAME, OMLX_COMB_ENGINE_NAME]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(requestedPaths).toEqual([MAIN_MODEL_PATHS]);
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

  it('stays ready while the oMLX comb server is down, since comb fields fall back', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    const isReadingModelReady = createReadingModelCheck(
      readSettings(COMB_MODEL_SETTINGS),
      async () => recognizerReadingSeven,
    );

    expect(await isReadingModelReady()).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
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
      expect(dependencies.boxClassifier.checkWrittenBox).toEqual(expect.any(Function));
      await dependencies.fieldAligner.close();
    } finally {
      cleanUp();
    }
  });
});
