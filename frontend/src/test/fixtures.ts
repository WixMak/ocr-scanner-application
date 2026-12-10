import type {
  DigitsFormFormat,
  ExtractedField,
  ExtractionProgressEvent,
  HealthStatus,
  ResultPage,
  Template,
  TemplateDraft,
  TemplateField,
  TemplateSummary,
} from '../api/schemas';
import type { ExtractionProgress } from '../features/extraction/extractionView';

/** A form read to the end, as the extraction stream reports it bit by bit. */
export type ExtractionResult = {
  templateId: string;
  templateName: string;
  pages: ResultPage[];
  values: Record<string, string>;
  fields: ExtractedField[];
  durationMs: number;
};

export const TEMPLATE_ID = 'a'.repeat(32);
export const DRAFT_ID = 'b'.repeat(32);
export const IMAGE_SIZE = { width: 1654, height: 2339 };
export const PAGE_SIZE = { imageWidth: IMAGE_SIZE.width, imageHeight: IMAGE_SIZE.height };
export const RESULT_IMAGE_DATA_URL = 'data:image/jpeg;base64,AAAA';
export const SECOND_RESULT_IMAGE_DATA_URL = 'data:image/jpeg;base64,BBBB';
export const NAME_CROP_IMAGE_DATA_URL = 'data:image/jpeg;base64,CCCC';
export const PHONE_CROP_IMAGE_DATA_URL = 'data:image/jpeg;base64,DDDD';
export const DATE_CROP_IMAGE_DATA_URL = 'data:image/jpeg;base64,IIII';
export const UPLOADED_IMAGE_DATA_URL = 'data:image/jpeg;base64,EEEE';
export const SECOND_UPLOADED_IMAGE_DATA_URL = 'data:image/jpeg;base64,FFFF';
export const STRAIGHTENED_IMAGE_DATA_URL = 'data:image/jpeg;base64,GGGG';
export const SECOND_STRAIGHTENED_IMAGE_DATA_URL = 'data:image/jpeg;base64,HHHH';

export const nameField: TemplateField = {
  id: 'field-name',
  key: 'full_name',
  label: '姓名 Full Name',
  fieldType: 'text',
  pageIndex: 0,
  box: { x: 384, y: 233, width: 1147, height: 75 },
  options: [],
};

export const phoneField: TemplateField = {
  id: 'field-phone',
  key: 'phone',
  label: '电话 Phone',
  fieldType: 'number',
  pageIndex: 0,
  box: { x: 328, y: 482, width: 1203, height: 86 },
  options: [],
};

export const accountTypeField: TemplateField = {
  id: 'field-account-type',
  key: 'bank_account_type',
  label: 'Bank Account Type 銀行帳戶類別',
  fieldType: 'choice',
  pageIndex: 0,
  box: { x: 200, y: 700, width: 434, height: 34 },
  options: [
    {
      id: 'option-personal',
      label: 'Personal 個人',
      box: { x: 200, y: 700, width: 34, height: 34 },
    },
    { id: 'option-joint', label: 'Joint 聯名', box: { x: 600, y: 700, width: 34, height: 34 } },
  ],
};

export const draft: TemplateDraft = {
  draftId: DRAFT_ID,
  pages: [PAGE_SIZE],
  fields: [nameField, phoneField],
};

export const signatureField: TemplateField = {
  id: 'field-signature',
  key: 'signature',
  label: 'Signature',
  fieldType: 'text',
  pageIndex: 1,
  box: { x: 100, y: 1900, width: 800, height: 120 },
  options: [],
};

export const draftWithChoice: TemplateDraft = {
  draftId: DRAFT_ID,
  pages: [PAGE_SIZE],
  fields: [nameField, accountTypeField],
};

export const twoPageDraft: TemplateDraft = {
  draftId: DRAFT_ID,
  pages: [PAGE_SIZE, PAGE_SIZE],
  fields: [nameField, phoneField, signatureField],
};

export const memberAccountFormat: DigitsFormFormat = {
  id: 'format-member-account',
  name: 'Member account number',
  kind: 'digits',
  minLength: 8,
  maxLength: 8,
};

export const template: Template = {
  id: TEMPLATE_ID,
  name: 'MPF Enrolment',
  pages: [PAGE_SIZE],
  formats: [],
  fields: [nameField, phoneField],
  createdAt: '2026-11-20T08:00:00Z',
  updatedAt: '2026-11-21T09:30:00Z',
};

export const templateSummary: TemplateSummary = {
  id: TEMPLATE_ID,
  name: template.name,
  fieldCount: 2,
  updatedAt: template.updatedAt,
};

export const healthyStatus: HealthStatus = {
  readingModel: { model: 'PP-OCRv6_medium_rec.onnx', isAvailable: true },
};

export const extractionResult: ExtractionResult = {
  templateId: TEMPLATE_ID,
  templateName: template.name,
  pages: [
    {
      ...PAGE_SIZE,
      pageIndex: 0,
      scanPageNumber: 1,
      imageDataUrl: RESULT_IMAGE_DATA_URL,
      isAligned: true,
    },
  ],
  values: { full_name: '陈大文', phone: '9123 4567', signed_date: '' },
  fields: [
    {
      fieldId: nameField.id,
      key: nameField.key,
      label: nameField.label,
      fieldType: 'text',
      pageIndex: 0,
      box: nameField.box,
      cropImageDataUrl: NAME_CROP_IMAGE_DATA_URL,
      value: '陈大文',
      confidence: 0.98,
      status: 'confirmed',
      readings: [{ engine: 'paddle', model: 'PP-OCRv6_medium_rec', text: '陈大文', confidence: 0.98 }],
      readDurationMs: 2900,
      boxCheck: {
        kind: 'written',
        state: { label: 'normal', confidence: 0.99 },
        script: { label: 'chinese', confidence: 0.96 },
      },
      writingLines: {
        source: 'detection',
        cropWidth: 600,
        cropHeight: 120,
        textRegions: [
          { top: 12, bottom: 52, left: 20, right: 240 },
          { top: 14, bottom: 50, left: 260, right: 420 },
          { top: 66, bottom: 108, left: 20, right: 300 },
        ],
        lines: [
          { top: 12, bottom: 59 },
          { top: 59, bottom: 108 },
        ],
      },
    },
    {
      fieldId: phoneField.id,
      key: phoneField.key,
      label: phoneField.label,
      fieldType: 'number',
      pageIndex: 0,
      box: phoneField.box,
      cropImageDataUrl: PHONE_CROP_IMAGE_DATA_URL,
      value: '9123 4567',
      confidence: 0.62,
      status: 'review',
      readings: [
        { engine: 'paddle', model: 'PP-OCRv6_medium_rec', text: '9123 4567', confidence: 0.62 },
      ],
      readDurationMs: 3420,
      boxCheck: {
        kind: 'written',
        state: { label: 'struck', confidence: 0.81 },
        script: { label: 'digits', confidence: 0.97 },
      },
      writingLines: {
        source: 'ruledLines',
        cropWidth: 500,
        cropHeight: 60,
        textRegions: [],
        lines: [{ top: 8, bottom: 52 }],
      },
    },
    {
      fieldId: 'field-signed',
      key: 'signed_date',
      label: '',
      fieldType: 'date',
      pageIndex: 0,
      box: { x: 484, y: 1240, width: 1124, height: 72 },
      cropImageDataUrl: DATE_CROP_IMAGE_DATA_URL,
      value: '',
      confidence: 1,
      status: 'empty',
      readings: [],
      readDurationMs: 0,
    },
  ],
  durationMs: 8150,
};

export const twoPageExtractionResult: ExtractionResult = {
  ...extractionResult,
  pages: [
    {
      ...PAGE_SIZE,
      pageIndex: 0,
      scanPageNumber: 1,
      imageDataUrl: RESULT_IMAGE_DATA_URL,
      isAligned: true,
    },
    {
      ...PAGE_SIZE,
      pageIndex: 1,
      scanPageNumber: 2,
      imageDataUrl: SECOND_RESULT_IMAGE_DATA_URL,
      isAligned: false,
    },
  ],
  fields: extractionResult.fields.map((field) =>
    field.key === 'signed_date' ? { ...field, pageIndex: 1 } : field,
  ),
};

export const levelScanExtractionResult: ExtractionResult = {
  ...extractionResult,
  pages: extractionResult.pages.map((page) => ({
    ...page,
    straighteningPreview: {
      uploadedImageDataUrl: UPLOADED_IMAGE_DATA_URL,
      straightenedImageDataUrl: UPLOADED_IMAGE_DATA_URL,
      tiltDegrees: 0,
    },
  })),
};

export const tiltedScanExtractionResult: ExtractionResult = {
  ...twoPageExtractionResult,
  pages: twoPageExtractionResult.pages.map((page, pageIndex) => ({
    ...page,
    straighteningPreview:
      pageIndex === 0
        ? {
            uploadedImageDataUrl: UPLOADED_IMAGE_DATA_URL,
            straightenedImageDataUrl: STRAIGHTENED_IMAGE_DATA_URL,
            tiltDegrees: 0.6,
          }
        : {
            uploadedImageDataUrl: SECOND_UPLOADED_IMAGE_DATA_URL,
            straightenedImageDataUrl: SECOND_STRAIGHTENED_IMAGE_DATA_URL,
            tiltDegrees: -0.35,
          },
  })),
};

export const reorderedScanExtractionResult: ExtractionResult = {
  ...extractionResult,
  pages: [
    {
      ...PAGE_SIZE,
      pageIndex: 0,
      scanPageNumber: 2,
      imageDataUrl: RESULT_IMAGE_DATA_URL,
      isAligned: false,
    },
    {
      ...PAGE_SIZE,
      pageIndex: 2,
      scanPageNumber: 1,
      imageDataUrl: SECOND_RESULT_IMAGE_DATA_URL,
      isAligned: true,
    },
  ],
  fields: extractionResult.fields.map((field) =>
    field.key === 'signed_date' ? { ...field, pageIndex: 2 } : field,
  ),
};

const toPendingField = ({ fieldId, key, label, fieldType, pageIndex, box }: ExtractedField) => ({
  fieldId,
  key,
  label,
  fieldType,
  pageIndex,
  box,
});

export const toStartedEvent = (result: ExtractionResult): ExtractionProgressEvent => ({
  kind: 'started',
  templateId: result.templateId,
  templateName: result.templateName,
  pages: result.pages,
  fields: result.fields.map(toPendingField),
});

export const toFieldEvent = (field: ExtractedField): ExtractionProgressEvent => ({ kind: 'field', field });

export const STEPS_BEFORE_STARTED: ExtractionProgressEvent[] = [
  { kind: 'step', step: 'straightening' },
  { kind: 'step', step: 'matchingPages' },
  { kind: 'step', step: 'liningUp' },
];

export const STEPS_BEFORE_FIELDS: ExtractionProgressEvent[] = [
  { kind: 'step', step: 'checkingBoxes' },
  { kind: 'step', step: 'readingFields' },
];

/** Every event of a stream that reads the whole result, in the order the server sends them. */
export const toExtractionEvents = (result: ExtractionResult): ExtractionProgressEvent[] => [
  ...STEPS_BEFORE_STARTED,
  toStartedEvent(result),
  ...STEPS_BEFORE_FIELDS,
  ...result.fields.map(toFieldEvent),
  { kind: 'finished', durationMs: result.durationMs },
];

export const toFinishedProgress = (result: ExtractionResult): ExtractionProgress => ({
  templateId: result.templateId,
  templateName: result.templateName,
  pages: result.pages,
  fieldsToRead: result.fields.map(toPendingField),
  readFields: Object.fromEntries(result.fields.map((field) => [field.fieldId, field])),
  durationMs: result.durationMs,
});

export const makeFile = (name: string, type: string, sizeInBytes = 4): File => {
  const file = new File(['x'.repeat(Math.min(sizeInBytes, 16))], name, { type });
  Object.defineProperty(file, 'size', { value: sizeInBytes });
  return file;
};
