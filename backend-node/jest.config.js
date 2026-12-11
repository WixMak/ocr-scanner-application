const isIntegrationRun = process.env.RUN_INTEGRATION === 'true';

/** @type {import('jest').Config} */
export default {
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/scripts'],
  extensionsToTreatAsEsm: ['.ts'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true, tsconfig: 'tsconfig.json' }],
  },
  testPathIgnorePatterns: isIntegrationRun ? [] : ['\\.integration\\.test\\.ts$'],
  testTimeout: isIntegrationRun ? 120000 : 20000,
  // The worker entry runs on its own thread, out of coverage's sight; its handler is tested directly.
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.test.ts',
    '!src/app/server.ts',
    '!src/fields/fieldAlignmentWorker.ts',
    '!src/test/**',
  ],
};
