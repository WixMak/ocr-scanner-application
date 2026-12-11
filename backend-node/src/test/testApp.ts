import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDependencies } from '../api/dependencies.js';
import { createApp } from '../app/app.js';
import { readSettings } from '../app/config.js';
import { inProcessFieldAligner } from '../fields/fieldAlignmentPool.js';
import { TemplateStore } from '../templates/templateStore.js';
import {
  createFakeBoxClassifier,
  createFakeCropReader,
  createFakeFieldDetector,
  createFakeFieldReader,
} from './fakes.js';
import { NAME_ANSWER_BOX } from './forms.js';
import { createDetectedSlot } from '../templates/fieldDetection.js';

/** A temporary data folder for one test, removed again by `cleanUp`. */
export const createTempDataDir = (): { dataDir: string; cleanUp: () => void } => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ocr-form-scanner-test-'));
  return { dataDir, cleanUp: () => rmSync(dataDir, { recursive: true, force: true }) };
};

export const nameSlot = () => createDetectedSlot('Name', NAME_ANSWER_BOX);

export const createTestDependencies = (
  dataDir: string,
  overrides: Partial<AppDependencies> = {},
): AppDependencies => {
  const settings = readSettings({ OCR_DATA_DIR: dataDir });
  return {
    settings,
    store: new TemplateStore(dataDir),
    detector: createFakeFieldDetector([nameSlot()]),
    printedTextReader: createFakeCropReader({ name: 'fake-heading', text: '', confidence: 0 }),
    reader: createFakeFieldReader(),
    fieldAligner: inProcessFieldAligner,
    boxClassifier: createFakeBoxClassifier(),
    isReadingModelReady: async () => false,
    ...overrides,
  };
};

export const createTestApp = async (dependencies: AppDependencies): Promise<FastifyInstance> => {
  const app = await createApp(dependencies);
  await app.ready();
  return app;
};
