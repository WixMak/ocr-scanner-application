import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import type { FieldAligner } from '../src/imaging/fieldAlignmentPool.js';
import { loadPageImages } from '../src/imaging/page.js';
import type { FieldValueReader } from '../src/ocr/types.js';
import { extractFormValues } from '../src/services/formProcessing.js';
import {
  scoreFieldReading,
  type FieldReadingScore,
} from '../src/services/readingEvaluation.js';
import type { TemplateStore } from '../src/services/templateStore.js';

const ANSWER_FILE_EXTENSION = '.json';

const answerFileSchema = z.object({
  templateId: z.string().min(1),
  /** The filled-in scan, relative to the answer file. */
  scanFile: z.string().min(1),
  /** The correct value of each field to score, by field key; '' when the field is left blank. */
  values: z.record(z.string(), z.string()),
});

export type ReadingCase = {
  name: string;
  templateId: string;
  scanPath: string;
  expectedValues: Record<string, string>;
};

export type ReadingCaseScore = {
  caseName: string;
  templateName: string;
  formDurationMs: number;
  fieldScores: FieldReadingScore[];
};

export class NoReadingCasesError extends Error {
  constructor(readingSetDir: string) {
    super(`No answer files in ${readingSetDir}. Add one <case>.json per filled-in scan.`);
    this.name = 'NoReadingCasesError';
  }
}

export class InvalidReadingCaseError extends Error {
  constructor(answerFilePath: string, reason: string) {
    super(`${answerFilePath}: ${reason}`);
    this.name = 'InvalidReadingCaseError';
  }
}

const parseAnswerFile = (answerFilePath: string): z.infer<typeof answerFileSchema> => {
  const parsed = answerFileSchema.safeParse(JSON.parse(readFileSync(answerFilePath, 'utf-8')));
  if (!parsed.success) {
    throw new InvalidReadingCaseError(answerFilePath, z.prettifyError(parsed.error));
  }
  return parsed.data;
};

const loadReadingCase = (answerFilePath: string): ReadingCase => {
  const answers = parseAnswerFile(answerFilePath);
  const scanPath = resolve(dirname(answerFilePath), answers.scanFile);
  if (!existsSync(scanPath)) {
    throw new InvalidReadingCaseError(answerFilePath, `scan not found at ${scanPath}`);
  }
  return {
    name: basename(answerFilePath, ANSWER_FILE_EXTENSION),
    templateId: answers.templateId,
    scanPath,
    expectedValues: answers.values,
  };
};

/** Every `<case>.json` in the folder, sorted by name, or only the cases named. */
export const loadReadingCases = (
  readingSetDir: string,
  caseNames: readonly string[] = [],
): ReadingCase[] => {
  const answerFileNames = existsSync(readingSetDir)
    ? readdirSync(readingSetDir)
        .filter((fileName) => fileName.endsWith(ANSWER_FILE_EXTENSION))
        .sort()
    : [];
  const cases = answerFileNames.map((fileName) => loadReadingCase(join(readingSetDir, fileName)));
  const chosenCases =
    caseNames.length > 0
      ? cases.filter((readingCase) => caseNames.includes(readingCase.name))
      : cases;
  if (chosenCases.length === 0) {
    throw new NoReadingCasesError(readingSetDir);
  }
  return chosenCases;
};

/** Extract the scan with its template and score each field the answer file lists. */
export const scoreReadingCase = async (
  readingCase: ReadingCase,
  {
    store,
    reader,
    fieldReadConcurrency,
    fieldAligner,
  }: {
    store: TemplateStore;
    reader: FieldValueReader;
    fieldReadConcurrency: number;
    fieldAligner: FieldAligner;
  },
): Promise<ReadingCaseScore> => {
  const template = await store.get(readingCase.templateId);
  const result = await extractFormValues(await loadPageImages(readFileSync(readingCase.scanPath)), {
    template,
    blankPages: await store.loadBlankPages(template),
    reader,
    fieldReadConcurrency,
    fieldAligner,
  });
  const fieldsByKey = new Map(result.fields.map((field) => [field.key, field]));
  const fieldScores = Object.entries(readingCase.expectedValues).map(([key, expectedValue]) => {
    const field = fieldsByKey.get(key);
    if (field === undefined) {
      throw new InvalidReadingCaseError(
        readingCase.name,
        `template '${template.name}' has no field '${key}'`,
      );
    }
    return scoreFieldReading(field, expectedValue);
  });
  return {
    caseName: readingCase.name,
    templateName: template.name,
    formDurationMs: result.durationMs,
    fieldScores,
  };
};
