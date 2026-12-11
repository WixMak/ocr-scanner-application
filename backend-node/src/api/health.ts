import { basename } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { HealthStatus } from '../shared/schemas.js';
import type { AppDependencies } from './dependencies.js';

export const registerHealthRoutes = (
  app: FastifyInstance,
  { settings, isReadingModelReady }: AppDependencies,
): void => {
  app.get('/api/health', async (): Promise<HealthStatus> => ({
    readingModel: {
      model: basename(settings.paddleModelPath),
      isAvailable: await isReadingModelReady(),
    },
  }));
};
