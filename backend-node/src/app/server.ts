import { createDefaultDependencies, createReadingEngines } from '../api/dependencies.js';
import { createApp } from './app.js';
import { warmUpModels } from '../reading/modelWarmUp.js';

const HOST = '127.0.0.1';
const PORT = 8000;

const dependencies = createDefaultDependencies();
const app = await createApp(dependencies, { isLoggingEnabled: true });
await app.listen({ host: HOST, port: PORT });

const [modelWarmUps] = await Promise.all([
  warmUpModels(createReadingEngines(dependencies.settings)),
  dependencies.fieldAligner.start(),
]);
app.log.info({ modelWarmUps }, 'Models and field alignment workers are ready');
