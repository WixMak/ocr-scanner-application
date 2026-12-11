/**
 * Score blank-form field detection against your saved templates.
 *
 * Each saved template is the correct answer for its blank form, once you have fixed its fields in
 * the editor. This runs detection on every saved blank form again and reports, per template, which
 * saved fields it found, which it missed and which it made up. Run it before and after changing the
 * detection rules: a change is only an improvement if no template gets worse.
 *
 * The PaddleOCR model reads section headings to leave out staff-only sections.
 *
 * Run from backend/:
 *     npm run score-detection                            # every saved template
 *     npm run score-detection -- --template-id <id>      # just one
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import dayjs from 'dayjs';
import { createPaddleEngine } from '../src/api/dependencies.js';
import { getSettings } from '../src/app/config.js';
import type { TemplateField } from '../src/shared/schemas.js';
import {
  NoTemplatesError,
  evaluateTemplates,
  toReportField,
  type TemplateScore,
} from './scoring.js';

const PERCENT = 100;
const NAME_COLUMN_WIDTH = 28;
const COUNT_COLUMN_WIDTHS = [7, 7, 9, 8, 9, 12] as const;
const RATE_COLUMN_WIDTHS = [8, 10] as const;
const POSITION_WIDTH = 24;

const describeKind = (field: TemplateField): string =>
  field.options.length > 0 ? `${field.fieldType}[${field.options.length}]` : field.fieldType;

const describe = (field: TemplateField): string => {
  const { x, y, width, height } = field.box;
  const position = `(${x}, ${y}, ${width}x${height})`.padEnd(POSITION_WIDTH);
  return `page ${field.pageIndex + 1} ${position} ${describeKind(field)} '${field.label}'`;
};

const formatRate = (rate: number, width: number): string =>
  `${(rate * PERCENT).toFixed(1).padStart(width)}%`;

const printReport = (scores: TemplateScore[]): void => {
  const [saved, found, matched, missed, madeUp, wrongKind] = COUNT_COLUMN_WIDTHS;
  const [recallWidth, precisionWidth] = RATE_COLUMN_WIDTHS;
  const header =
    'Template'.padEnd(NAME_COLUMN_WIDTH) +
    'Saved'.padStart(saved) +
    'Found'.padStart(found) +
    'Matched'.padStart(matched) +
    'Missed'.padStart(missed) +
    'Made up'.padStart(madeUp) +
    'Wrong kind'.padStart(wrongKind) +
    'Recall'.padStart(recallWidth + 1) +
    'Precision'.padStart(precisionWidth + 1);
  console.log(`\n${header}`);
  console.log('-'.repeat(header.length));
  for (const { score } of scores) {
    console.log(
      score.templateName.slice(0, NAME_COLUMN_WIDTH - 1).padEnd(NAME_COLUMN_WIDTH) +
        String(score.expectedCount).padStart(saved) +
        String(score.detectedCount).padStart(found) +
        String(score.matches.length).padStart(matched) +
        String(score.missed.length).padStart(missed) +
        String(score.madeUp.length).padStart(madeUp) +
        String(score.differentKind.length).padStart(wrongKind) +
        formatRate(score.recall, recallWidth) +
        formatRate(score.precision, precisionWidth),
    );
  }
  scores.forEach(({ score }) => printDifferences(score));
};

const printDifferences = (score: TemplateScore['score']): void => {
  if (score.missed.length + score.madeUp.length + score.differentKind.length === 0) {
    return;
  }
  console.log(`\n${score.templateName}`);
  score.missed.forEach((field) => console.log(`  missed      ${describe(field)}`));
  score.madeUp.forEach((field) => console.log(`  made up     ${describe(field)}`));
  score.differentKind.forEach((match) =>
    console.log(
      `  wrong kind  ${describe(match.expected)}  detected as ${describeKind(match.detected)}`,
    ),
  );
};

const writeReport = (scores: TemplateScore[], reportsDir: string): string => {
  mkdirSync(reportsDir, { recursive: true });
  const timestamp = dayjs().toISOString().replaceAll(/[-:]|\.\d+/g, '');
  const reportPath = join(reportsDir, `detection-${timestamp}.json`);
  const report = scores.map(({ score }) => ({
    template: score.templateName,
    recall: score.recall,
    precision: score.precision,
    missed: score.missed.map(toReportField),
    madeUp: score.madeUp.map(toReportField),
    wrongKind: score.differentKind.map((match) => ({
      saved: toReportField(match.expected),
      detected: toReportField(match.detected),
    })),
  }));
  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');
  return reportPath;
};

const main = async (): Promise<void> => {
  const { values } = parseArgs({
    options: { 'template-id': { type: 'string', multiple: true, default: [] } },
  });
  const settings = getSettings();
  const printedTextReader = createPaddleEngine(settings);
  const scores = await evaluateTemplates(
    settings.dataDir,
    values['template-id'],
    printedTextReader,
    (name) => console.log(`  scored ${name}`),
  );
  printReport(scores);
  const reportPath = writeReport(scores, join(settings.dataDir, 'reports'));
  console.log(`\nEvery difference is listed in ${reportPath}`);
};

try {
  await main();
} catch (error) {
  if (!(error instanceof NoTemplatesError)) {
    throw error;
  }
  console.error(error.message);
  process.exitCode = 1;
}
