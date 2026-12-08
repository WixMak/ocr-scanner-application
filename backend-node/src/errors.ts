import type { ErrorResponse } from './schemas.js';

export const ERROR_CODES = {
  unsupportedFile: 'unsupported_file',
  fileTooLarge: 'file_too_large',
  templateNotFound: 'template_not_found',
  draftNotFound: 'draft_not_found',
  fieldOutsideImage: 'field_outside_image',
  missingFormPages: 'missing_form_pages',
  ocrEngineUnavailable: 'ocr_engine_unavailable',
  internalError: 'internal_error',
} as const;

export const HTTP_STATUS = {
  ok: 200,
  created: 201,
  noContent: 204,
  notFound: 404,
  requestEntityTooLarge: 413,
  unprocessableEntity: 422,
  internalServerError: 500,
  serviceUnavailable: 503,
} as const;

type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
type HttpStatus = (typeof HTTP_STATUS)[keyof typeof HTTP_STATUS];

type AppErrorDetails = {
  code: ErrorCode;
  status: HttpStatus;
  message: string;
  pageNumbers?: number[];
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: HttpStatus;
  readonly pageNumbers: number[] | undefined;

  constructor({ code, status, message, pageNumbers }: AppErrorDetails) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.pageNumbers = pageNumbers;
  }

  toResponse(): ErrorResponse {
    const response: ErrorResponse = { code: this.code, message: this.message };
    if (this.pageNumbers !== undefined) {
      response.pageNumbers = this.pageNumbers;
    }
    return response;
  }
}

export class UnsupportedFileError extends AppError {
  constructor(message = 'The file is not a readable image or PDF.') {
    super({ code: ERROR_CODES.unsupportedFile, status: HTTP_STATUS.unprocessableEntity, message });
  }
}

export class FileTooLargeError extends AppError {
  constructor(maxBytes: number) {
    super({
      code: ERROR_CODES.fileTooLarge,
      status: HTTP_STATUS.requestEntityTooLarge,
      message: `The file is larger than ${maxBytes} bytes.`,
    });
  }
}

export class TemplateNotFoundError extends AppError {
  constructor() {
    super({
      code: ERROR_CODES.templateNotFound,
      status: HTTP_STATUS.notFound,
      message: 'Template not found.',
    });
  }
}

export class DraftNotFoundError extends AppError {
  constructor() {
    super({
      code: ERROR_CODES.draftNotFound,
      status: HTTP_STATUS.notFound,
      message: 'Draft not found.',
    });
  }
}

export class FieldOutsideImageError extends AppError {
  constructor(fieldKey: string) {
    super({
      code: ERROR_CODES.fieldOutsideImage,
      status: HTTP_STATUS.unprocessableEntity,
      message: `Field '${fieldKey}' extends outside the form image.`,
    });
  }
}

export class MissingFormPagesError extends AppError {
  constructor(pageNumbers: number[]) {
    super({
      code: ERROR_CODES.missingFormPages,
      status: HTTP_STATUS.unprocessableEntity,
      message: `The scan is missing form pages with fields on them: ${pageNumbers.join(', ')}.`,
      pageNumbers,
    });
  }
}

export class PaddleModelUnavailableError extends AppError {
  constructor(modelPath: string) {
    super({
      code: ERROR_CODES.ocrEngineUnavailable,
      status: HTTP_STATUS.serviceUnavailable,
      message:
        `The PaddleOCR model '${modelPath}' could not be loaded. ` +
        'Check the OCR_PADDLE_*_PATH settings.',
    });
  }
}

export class CombModelUnavailableError extends AppError {
  constructor(url: string) {
    super({
      code: ERROR_CODES.ocrEngineUnavailable,
      status: HTTP_STATUS.serviceUnavailable,
      message:
        `The comb model server at '${url}' gave no usable answer. ` +
        'Check that oMLX is running and the OCR_COMB_OMLX_* settings.',
    });
  }
}

export class BoxClassifierUnavailableError extends AppError {
  constructor(modelDir: string) {
    super({
      code: ERROR_CODES.ocrEngineUnavailable,
      status: HTTP_STATUS.serviceUnavailable,
      message:
        `The box classifier in '${modelDir}' could not be loaded. ` +
        'Check OCR_BOX_CLASSIFIER_MODEL_DIR.',
    });
  }
}
