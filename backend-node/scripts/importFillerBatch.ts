/**
 * Turn a batch of forms made by the POC's form filler into reading-set answer files, so
 * `score-reading --reading-set <out>` and `export-golden-crops --reading-set <out>` can use them.
 *
 * The filler's forms are synthetic (pasted handwriting, a simulated scan): keep them in their own
 * folder, never in data/reading-set or a golden set, which hold real scans.
 *
 * Run from backend-node/:
 *     npm run import-filler-batch -- --batch ~/Downloads/empf-ocr-dde-poc-main/runs/DDA-batch-100 \
 *         --template ba0308fa816e436096e00c59aef03490 --out data/reading-sets/dda-batch-100
 */

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  AnswerFolderNotEmptyError,
  InvalidFillerFormError,
  UnknownFillerFieldError,
  UnknownFillerSchemaError,
  importFillerBatch,
} from './fillerBatch.js';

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

const main = (): void => {
  const { values } = parseArgs({
    options: {
      batch: { type: 'string' },
      template: { type: 'string' },
      out: { type: 'string' },
    },
  });
  const outDir = resolve(requireOption(values.out, 'out'));
  const formCount = importFillerBatch(resolve(requireOption(values.batch, 'batch')), {
    outDir,
    templateId: requireOption(values.template, 'template'),
  });
  console.log(`Wrote ${formCount} answer files to ${outDir}`);
};

try {
  main();
} catch (error) {
  const isUsageError =
    error instanceof MissingOptionError ||
    error instanceof AnswerFolderNotEmptyError ||
    error instanceof InvalidFillerFormError ||
    error instanceof UnknownFillerFieldError ||
    error instanceof UnknownFillerSchemaError;
  if (!isUsageError) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
