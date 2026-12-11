/**
 * Cut a golden set: the crops the app's reader is given for real filled-in scans, each with the
 * checked value, to measure a handwriting recogniser on what production will show it.
 *
 * Takes reading-set answer files (see scoreReading.ts): each names a template, a scan and the
 * correct value of each field. Every listed written field that is not blank becomes one PNG crop
 * and one `golden.jsonl` row (image, label, form, key, fieldType, case, source, scanSha256).
 * With --keep-lines only printed text is erased (underlines, box borders and comb cells stay) and
 * each crop is cut to its writing, for a recogniser trained that way; rows and cases record which.
 * `manifest.json` records the version, the date and each scan's SHA-256, so a training set can be
 * checked never to contain a golden scan. A golden set goes into a new folder and is never changed;
 * cut a new version instead.
 *
 * No model is needed: fields are cropped, not read.
 *
 * Run from backend-node/:
 *     npm run export-golden-crops -- --out ../golden/v1 --version v1
 *     npm run export-golden-crops -- --out ../golden/v1 --version v1 --reading-set data/golden-scans --case dda-sample-1
 *     npm run export-golden-crops -- --out ../golden/v1-lines-kept --version v1-lines-kept --keep-lines
 */

import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createDefaultDependencies } from '../src/api/dependencies.js';
import { getSettings } from '../src/app/config.js';
import {
  GOLDEN_ROWS_FILE,
  GoldenSetFolderNotEmptyError,
  cutGoldenCase,
  writeGoldenSet,
  type GoldenCase,
} from './goldenSet.js';
import { InvalidReadingCaseError, NoReadingCasesError, loadReadingCases } from './readingSet.js';

class MissingOptionError extends Error {
  constructor(option: string) {
    super(`--${option} is required`);
    this.name = 'MissingOptionError';
  }
}

const requireOption = (value: string | undefined, option: string): string => {
  if (value === undefined || value === '') {
    throw new MissingOptionError(option);
  }
  return value;
};

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      version: { type: 'string' },
      'reading-set': { type: 'string' },
      case: { type: 'string', multiple: true, default: [] },
      'keep-lines': { type: 'boolean', default: false },
    },
  });
  const outDir = resolve(requireOption(values.out, 'out'));
  const version = requireOption(values.version, 'version');
  const settings = getSettings();
  const readingSetDir = values['reading-set'] ?? join(settings.dataDir, 'reading-set');
  const readingCases = loadReadingCases(readingSetDir, values.case);
  const { store, fieldAligner } = createDefaultDependencies(settings);
  const cases: GoldenCase[] = [];
  try {
    await fieldAligner.start();
    for (const readingCase of readingCases) {
      const goldenCase = await cutGoldenCase(readingCase, {
        store,
        fieldReadConcurrency: settings.fieldReadConcurrency,
        fieldAligner,
        shouldKeepLines: values['keep-lines'],
      });
      cases.push(goldenCase);
      console.log(
        `  ${goldenCase.caseName}: ${goldenCase.crops.length} crops, ${goldenCase.skipped.length} skipped`,
      );
    }
  } finally {
    await fieldAligner.close();
  }
  const cropCount = await writeGoldenSet(outDir, { version, cases });
  console.log(`\nWrote ${cropCount} golden crops to ${join(outDir, GOLDEN_ROWS_FILE)}`);
};

try {
  await main();
} catch (error) {
  const isUsageError =
    error instanceof NoReadingCasesError ||
    error instanceof InvalidReadingCaseError ||
    error instanceof GoldenSetFolderNotEmptyError ||
    error instanceof MissingOptionError;
  if (!isUsageError) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
