import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const GENERATED_FILE_SUFFIX = '.generated.json';
const SCAN_FILE_SUFFIX = '-scan.pdf';
const ANSWER_FILE_EXTENSION = '.json';
const BLANK_VALUE = '';

/** What the POC's form filler records for one form: the form schema, the writer and every field it wrote. */
const generatedFormSchema = z.object({
  form: z.string().min(1),
  writer: z.string().min(1),
  fields: z.array(z.object({ key: z.string().min(1), text: z.string() })),
});

export type GeneratedForm = z.infer<typeof generatedFormSchema>;

/**
 * Which app template field each filler field is checked against. Tick boxes and signatures map to
 * null: the reading set scores written values only, but naming them means an unknown key is a
 * schema change to look at, not a field to drop quietly.
 */
const TEMPLATE_KEYS_BY_FILLER_KEY_BY_SCHEMA: Readonly<
  Record<string, Readonly<Record<string, string | null>>>
> = {
  'S800-DDA-26V2': {
    'header.employerMemberName': 'employerMemberName',
    'header.accountNo': 'employerMemberAccountNo',
    'header.payrollGroupId': 'payrollGroupId',
    'bankAccount.bankName': 'bankName',
    'bankAccount.bankNo': 'bankNo',
    'bankAccount.branchNo': 'branchNo',
    'bankAccount.accountNo': 'accountNoExcludeBankNoAndBranchNoIncludeAccountSuffixNoForIntegr',
    'bankAccount.accountType': null,
    'bankAccount.holderName': 'englishNameOfBankAccountHolderSameAsBankRecords',
    'bankAccount.docType': null,
    'bankAccount.docTypeOther': 'othersPleaseSpecify',
    'bankAccount.docNo': 'documentNoSameAsBankRecords',
    'bankAccount.paymentLimitHkd': 'upperLimitForEachPayment',
    'bankAccount.holderSignature': null,
    'bankAccount.holderSignDate': 'dateDdMmYyyy',
    'jointHolder.name': 'englishNameOfJointBankAccountHolderSameAsBankRecords',
    'jointHolder.docType': null,
    'jointHolder.docTypeOther': 'othersPleaseSpecify2',
    'jointHolder.docNo': 'documentNoSameAsBankRecords2',
    'jointHolder.signature': null,
    'jointHolder.signDate': 'dateDdMmYyyy2',
    'declaration.signature': null,
    'declaration.signDate': 'date',
  },
};

export type FillerAnswerFile = {
  templateId: string;
  scanFile: string;
  /** The filler's writer, so forms can be split by writer; the reading set ignores it. */
  writer: string;
  values: Record<string, string>;
};

export class UnknownFillerSchemaError extends Error {
  constructor(schema: string) {
    super(
      `No template keys for filler schema '${schema}'. Known: ${Object.keys(TEMPLATE_KEYS_BY_FILLER_KEY_BY_SCHEMA).join(', ')}.`,
    );
    this.name = 'UnknownFillerSchemaError';
  }
}

export class UnknownFillerFieldError extends Error {
  constructor(schema: string, key: string) {
    super(`Filler schema '${schema}' wrote field '${key}', which has no template key.`);
    this.name = 'UnknownFillerFieldError';
  }
}

export class InvalidFillerFormError extends Error {
  constructor(filePath: string, reason: string) {
    super(`${filePath}: ${reason}`);
    this.name = 'InvalidFillerFormError';
  }
}

export class AnswerFolderNotEmptyError extends Error {
  constructor(outDir: string) {
    super(`${outDir} is not empty: import a batch into a new folder.`);
    this.name = 'AnswerFolderNotEmptyError';
  }
}

const templateKeysFor = (schema: string): Readonly<Record<string, string | null>> => {
  const templateKeys = TEMPLATE_KEYS_BY_FILLER_KEY_BY_SCHEMA[schema];
  if (templateKeys === undefined) {
    throw new UnknownFillerSchemaError(schema);
  }
  return templateKeys;
};

const blankValuesFor = (templateKeys: Readonly<Record<string, string | null>>) =>
  Object.fromEntries(
    Object.values(templateKeys)
      .filter((templateKey) => templateKey !== null)
      .map((templateKey) => [templateKey, BLANK_VALUE]),
  );

/**
 * The answer file for one filled form: every written template field, with the text exactly as
 * the filler wrote it, and '' for each one it left blank.
 */
export const toAnswerFile = (
  generatedForm: GeneratedForm,
  { templateId, scanFile }: { templateId: string; scanFile: string },
): FillerAnswerFile => {
  const templateKeys = templateKeysFor(generatedForm.form);
  const values: Record<string, string> = blankValuesFor(templateKeys);
  for (const { key, text } of generatedForm.fields) {
    const templateKey = templateKeys[key];
    if (templateKey === undefined) {
      throw new UnknownFillerFieldError(generatedForm.form, key);
    }
    if (templateKey !== null) {
      values[templateKey] = text;
    }
  }
  return { templateId, scanFile, writer: generatedForm.writer, values };
};

const parseGeneratedForm = (filePath: string): GeneratedForm => {
  const parsed = generatedFormSchema.safeParse(JSON.parse(readFileSync(filePath, 'utf-8')));
  if (!parsed.success) {
    throw new InvalidFillerFormError(filePath, z.prettifyError(parsed.error));
  }
  return parsed.data;
};

const isFolderWithFiles = (folder: string): boolean =>
  existsSync(folder) && readdirSync(folder).length > 0;

/**
 * Write one reading-set answer file per form in a filler batch (`<form>.generated.json` beside its
 * `<form>-scan.pdf`). The scan stays where it is: each answer file names it by its full path.
 */
export const importFillerBatch = (
  batchDir: string,
  { outDir, templateId }: { outDir: string; templateId: string },
): number => {
  if (isFolderWithFiles(outDir)) {
    throw new AnswerFolderNotEmptyError(outDir);
  }
  const formNames = readdirSync(batchDir)
    .filter((fileName) => fileName.endsWith(GENERATED_FILE_SUFFIX))
    .map((fileName) => fileName.slice(0, -GENERATED_FILE_SUFFIX.length))
    .sort();
  const answerFiles = formNames.map((formName) => {
    const generatedPath = join(batchDir, `${formName}${GENERATED_FILE_SUFFIX}`);
    const scanFile = resolve(batchDir, `${formName}${SCAN_FILE_SUFFIX}`);
    if (!existsSync(scanFile)) {
      throw new InvalidFillerFormError(generatedPath, `scan not found at ${scanFile}`);
    }
    return { formName, answerFile: toAnswerFile(parseGeneratedForm(generatedPath), { templateId, scanFile }) };
  });
  mkdirSync(outDir, { recursive: true });
  for (const { formName, answerFile } of answerFiles) {
    writeFileSync(
      join(outDir, `${formName}${ANSWER_FILE_EXTENSION}`),
      `${JSON.stringify(answerFile, null, 2)}\n`,
      'utf-8',
    );
  }
  return answerFiles.length;
};
