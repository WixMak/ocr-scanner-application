/**
 * Score how accurately and how fast filled-in forms are read.
 *
 * Each `data/reading-set/<case>.json` names a template, a filled-in scan and the correct value of
 * each field to check:
 *     { "templateId": "...", "scanFile": "scan.pdf", "values": { "bankNo": "024", "bankName": "" } }
 * `scanFile` is relative to the answer file; '' means the field was left blank. Fields not listed
 * are not scored. This extracts every scan again and reports, per field type, how many values were
 * read exactly, the character error rate, how many wrong values were marked confirmed (nobody
 * would check them) and the read time. Run it before and after changing how fields are read: a
 * change is only an improvement if no field type gets worse.
 *
 * The PaddleOCR model named by `OCR_PADDLE_MODEL_PATH` reads the fields, and the oMLX comb model
 * reads comb fields when `OCR_COMB_OMLX_*` is set; each wrong value says which one read it. Fields
 * are read `OCR_FIELD_READ_CONCURRENCY` at a time and lined up on `OCR_ALIGNMENT_WORKER_COUNT`
 * worker threads, as in the app.
 *
 * Run from backend/:
 *     npm run score-reading                        # every case
 *     npm run score-reading -- --case dda-sample-1 # just one
 *     npm run score-reading -- --reading-set data/reading-sets/dda-batch-100 # another folder
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import dayjs from 'dayjs';
import { createDefaultDependencies } from '../src/api/dependencies.js';
import { getSettings } from '../src/app/config.js';
import {
  describeReadBy,
  summariseReadings,
  summariseReadingsByFieldType,
  type FieldReadingScore,
  type ReadingSummary,
} from '../src/scoring/readingEvaluation.js';
import {
  InvalidReadingCaseError,
  NoReadingCasesError,
  loadReadingCases,
  scoreReadingCase,
  type ReadingCaseScore,
} from './readingSet.js';

const PERCENT = 100;
const MILLISECONDS_PER_SECOND = 1000;
const GROUP_COLUMN_WIDTH = 12;
const SUMMARY_COLUMN_WIDTHS = [8, 8, 9, 11, 12] as const;
const CASE_COLUMN_WIDTH = 24;
const CASE_EXACT_COLUMN_WIDTH = 8;
const FORM_TIME_COLUMN_WIDTH = 11;
const KEY_COLUMN_WIDTH = 36;
const STATUS_COLUMN_WIDTH = 10;

const formatPercent = (rate: number, width: number): string =>
  `${(rate * PERCENT).toFixed(1)}%`.padStart(width);

const formatSeconds = (milliseconds: number, width: number): string =>
  `${(milliseconds / MILLISECONDS_PER_SECOND).toFixed(2)}s`.padStart(width);

const printSummaryTable = (rows: [string, ReadingSummary][]): void => {
  const [fields, exact, errorRate, confirmedWrong, meanRead] = SUMMARY_COLUMN_WIDTHS;
  const header =
    'Field type'.padEnd(GROUP_COLUMN_WIDTH) +
    'Fields'.padStart(fields) +
    'Exact'.padStart(exact) +
    'Char err'.padStart(errorRate) +
    'Conf. wrong'.padStart(confirmedWrong) +
    'Mean read'.padStart(meanRead);
  console.log(`\n${header}`);
  console.log('-'.repeat(header.length));
  for (const [group, summary] of rows) {
    console.log(
      group.padEnd(GROUP_COLUMN_WIDTH) +
        String(summary.fieldCount).padStart(fields) +
        formatPercent(summary.exactRate, exact) +
        formatPercent(summary.characterErrorRate, errorRate) +
        String(summary.confirmedWrongCount).padStart(confirmedWrong) +
        formatSeconds(summary.meanReadDurationMs, meanRead),
    );
  }
};

const printCaseTimes = (caseScores: ReadingCaseScore[]): void => {
  console.log(
    '\n' +
      'Case'.padEnd(CASE_COLUMN_WIDTH) +
      'Exact'.padStart(CASE_EXACT_COLUMN_WIDTH) +
      'Form time'.padStart(FORM_TIME_COLUMN_WIDTH),
  );
  for (const caseScore of caseScores) {
    const summary = summariseReadings(caseScore.fieldScores);
    console.log(
      caseScore.caseName.padEnd(CASE_COLUMN_WIDTH) +
        `${summary.exactCount}/${summary.fieldCount}`.padStart(CASE_EXACT_COLUMN_WIDTH) +
        formatSeconds(caseScore.formDurationMs, FORM_TIME_COLUMN_WIDTH),
    );
  }
};

const describeMistake = (caseName: string, score: FieldReadingScore): string =>
  `  ${caseName.padEnd(CASE_COLUMN_WIDTH)}${score.key.slice(0, KEY_COLUMN_WIDTH - 1).padEnd(KEY_COLUMN_WIDTH)}` +
  `${score.status.padEnd(STATUS_COLUMN_WIDTH)}expected ${JSON.stringify(score.expected)}, ` +
  `read ${JSON.stringify(score.actual)} (confidence ${score.confidence}), ` +
  describeReadBy(score.readings);

const printMistakes = (caseScores: ReadingCaseScore[]): void => {
  const mistakes = caseScores.flatMap((caseScore) =>
    caseScore.fieldScores
      .filter((score) => !score.isExact)
      .map((score) => describeMistake(caseScore.caseName, score)),
  );
  if (mistakes.length === 0) {
    return;
  }
  console.log('\nWrong values');
  mistakes.forEach((mistake) => console.log(mistake));
};

const writeReport = (caseScores: ReadingCaseScore[], reportsDir: string): string => {
  mkdirSync(reportsDir, { recursive: true });
  const timestamp = dayjs().toISOString().replaceAll(/[-:]|\.\d+/g, '');
  const reportPath = join(reportsDir, `reading-${timestamp}.json`);
  const allScores = caseScores.flatMap((caseScore) => caseScore.fieldScores);
  const report = {
    overall: summariseReadings(allScores),
    byFieldType: Object.fromEntries(summariseReadingsByFieldType(allScores)),
    cases: caseScores,
  };
  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');
  return reportPath;
};

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      'reading-set': { type: 'string' },
      case: { type: 'string', multiple: true, default: [] },
    },
  });
  const settings = getSettings();
  const readingSetDir = values['reading-set'] ?? join(settings.dataDir, 'reading-set');
  const readingCases = loadReadingCases(readingSetDir, values.case);
  const { store, reader, fieldAligner } = createDefaultDependencies(settings);
  const caseScores: ReadingCaseScore[] = [];
  try {
    await fieldAligner.start();
    for (const readingCase of readingCases) {
      caseScores.push(
        await scoreReadingCase(readingCase, {
          store,
          reader,
          fieldReadConcurrency: settings.fieldReadConcurrency,
          fieldAligner,
        }),
      );
      console.log(`  scored ${readingCase.name}`);
    }
  } finally {
    await fieldAligner.close();
  }
  const allScores = caseScores.flatMap((caseScore) => caseScore.fieldScores);
  printSummaryTable([
    ...summariseReadingsByFieldType(allScores),
    ['all', summariseReadings(allScores)],
  ]);
  printCaseTimes(caseScores);
  printMistakes(caseScores);
  const reportPath = writeReport(caseScores, join(settings.dataDir, 'reports'));
  console.log(`\nEvery field is listed in ${reportPath}`);
};

try {
  await main();
} catch (error) {
  if (!(error instanceof NoReadingCasesError || error instanceof InvalidReadingCaseError)) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
