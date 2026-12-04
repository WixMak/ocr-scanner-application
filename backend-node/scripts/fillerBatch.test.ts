import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTempDataDir } from '../src/test/testApp.js';
import {
  AnswerFolderNotEmptyError,
  InvalidFillerFormError,
  UnknownFillerFieldError,
  UnknownFillerSchemaError,
  importFillerBatch,
  toAnswerFile,
  type GeneratedForm,
} from './fillerBatch.js';

const TEMPLATE_ID = 'dda-template';
const SCHEMA = 'S800-DDA-26V2';

const generatedForm = (fields: GeneratedForm['fields'], form = SCHEMA): GeneratedForm => ({
  form,
  writer: '134-f',
  fields,
});

let tempDir: { dataDir: string; cleanUp: () => void };

beforeEach(() => {
  tempDir = createTempDataDir();
});

afterEach(() => {
  tempDir.cleanUp();
});

describe('toAnswerFile', () => {
  it('checks each written field against its template key, as written', () => {
    const answerFile = toAnswerFile(
      generatedForm([
        { key: 'header.accountNo', text: '20043385' },
        { key: 'bankAccount.docNo', text: 'GA315961(9)' },
        { key: 'declaration.signDate', text: '27/03/2020' },
      ]),
      { templateId: TEMPLATE_ID, scanFile: '/batch/DDA-Gen-1-scan.pdf' },
    );

    expect(answerFile).toMatchObject({
      templateId: TEMPLATE_ID,
      scanFile: '/batch/DDA-Gen-1-scan.pdf',
      writer: '134-f',
      values: {
        employerMemberAccountNo: '20043385',
        documentNoSameAsBankRecords: 'GA315961(9)',
        date: '27/03/2020',
      },
    });
  });

  it('expects every written field the filler left out to be blank', () => {
    const { values } = toAnswerFile(generatedForm([]), {
      templateId: TEMPLATE_ID,
      scanFile: 'scan.pdf',
    });

    expect(Object.keys(values)).toHaveLength(17);
    expect(values).toMatchObject({ payrollGroupId: '', englishNameOfJointBankAccountHolderSameAsBankRecords: '' });
  });

  it('leaves out tick boxes and signatures, which are not written values', () => {
    const { values } = toAnswerFile(
      generatedForm([
        { key: 'bankAccount.accountType', text: 'X' },
        { key: 'declaration.signature', text: '' },
      ]),
      { templateId: TEMPLATE_ID, scanFile: 'scan.pdf' },
    );

    expect(Object.values(values)).toEqual(Array(17).fill(''));
  });

  it('refuses a field it has no template key for', () => {
    expect(() =>
      toAnswerFile(generatedForm([{ key: 'header.newField', text: '1' }]), {
        templateId: TEMPLATE_ID,
        scanFile: 'scan.pdf',
      }),
    ).toThrow(UnknownFillerFieldError);
  });

  it('refuses a form schema it has no template keys for', () => {
    expect(() =>
      toAnswerFile(generatedForm([], 'S800-PC-1'), { templateId: TEMPLATE_ID, scanFile: 'scan.pdf' }),
    ).toThrow(UnknownFillerSchemaError);
  });
});

describe('importFillerBatch', () => {
  const batchDir = (): string => join(tempDir.dataDir, 'batch');
  const outDir = (): string => join(tempDir.dataDir, 'answers');

  const addForm = (
    formName: string,
    { hasScan = true, generated = generatedForm([{ key: 'bankAccount.bankNo', text: '012' }]) }: {
      hasScan?: boolean;
      generated?: unknown;
    } = {},
  ): void => {
    mkdirSync(batchDir(), { recursive: true });
    writeFileSync(join(batchDir(), `${formName}.generated.json`), JSON.stringify(generated));
    if (hasScan) {
      writeFileSync(join(batchDir(), `${formName}-scan.pdf`), 'pdf');
    }
  };

  const readAnswerFile = (formName: string): unknown =>
    JSON.parse(readFileSync(join(outDir(), `${formName}.json`), 'utf-8'));

  it('writes one answer file per form, naming its scan by full path', () => {
    addForm('DDA-Gen-1');
    addForm('DDA-Gen-2');

    const formCount = importFillerBatch(batchDir(), { outDir: outDir(), templateId: TEMPLATE_ID });

    expect(formCount).toBe(2);
    expect(readdirSync(outDir()).sort()).toEqual(['DDA-Gen-1.json', 'DDA-Gen-2.json']);
    expect(readAnswerFile('DDA-Gen-1')).toMatchObject({
      templateId: TEMPLATE_ID,
      scanFile: join(batchDir(), 'DDA-Gen-1-scan.pdf'),
      values: { bankNo: '012' },
    });
  });

  it('refuses a form whose scan is missing, writing nothing', () => {
    addForm('DDA-Gen-1');
    addForm('DDA-Gen-2', { hasScan: false });

    expect(() => importFillerBatch(batchDir(), { outDir: outDir(), templateId: TEMPLATE_ID })).toThrow(
      InvalidFillerFormError,
    );
    expect(readdirSync(tempDir.dataDir)).toEqual(['batch']);
  });

  it('refuses a form the filler did not describe as expected', () => {
    addForm('DDA-Gen-1', { generated: { form: SCHEMA } });

    expect(() => importFillerBatch(batchDir(), { outDir: outDir(), templateId: TEMPLATE_ID })).toThrow(
      InvalidFillerFormError,
    );
  });

  it('refuses a folder that already has files', () => {
    addForm('DDA-Gen-1');
    mkdirSync(outDir());
    writeFileSync(join(outDir(), 'old.json'), '{}');

    expect(() => importFillerBatch(batchDir(), { outDir: outDir(), templateId: TEMPLATE_ID })).toThrow(
      AnswerFolderNotEmptyError,
    );
  });
});
