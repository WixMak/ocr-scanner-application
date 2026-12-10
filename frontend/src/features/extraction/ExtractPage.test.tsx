import { screen, within } from '@testing-library/react';
import {
  DATE_CROP_IMAGE_DATA_URL,
  NAME_CROP_IMAGE_DATA_URL,
  PHONE_CROP_IMAGE_DATA_URL,
  RESULT_IMAGE_DATA_URL,
  SECOND_RESULT_IMAGE_DATA_URL,
  SECOND_STRAIGHTENED_IMAGE_DATA_URL,
  SECOND_UPLOADED_IMAGE_DATA_URL,
  STRAIGHTENED_IMAGE_DATA_URL,
  TEMPLATE_ID,
  UPLOADED_IMAGE_DATA_URL,
  extractionResult,
  levelScanExtractionResult,
  makeFile,
  reorderedScanExtractionResult,
  templateSummary,
  tiltedScanExtractionResult,
  STEPS_BEFORE_FIELDS,
  STEPS_BEFORE_STARTED,
  toExtractionEvents,
  toFieldEvent,
  toStartedEvent,
  twoPageExtractionResult,
  type ExtractionResult,
} from '../../test/fixtures';
import type { ExtractedField } from '../../api/schemas';
import {
  createStreamedResponse,
  mockFetch,
  neverResolve,
  respondWith,
  streamEvents,
  streamText,
  type RouteHandler,
} from '../../test/mockFetch';
import { renderWithProviders } from '../../test/renderWithProviders';
import { ExtractPage } from './ExtractPage';

const FILLED_FORM = makeFile('filled.jpg', 'image/jpeg');

const streamResult = (result: ExtractionResult): RouteHandler => streamEvents(toExtractionEvents(result));

const mockExtractionBackend = (extract: RouteHandler = streamResult(extractionResult)) =>
  mockFetch({
    'GET /api/templates': respondWith([templateSummary]),
    'POST /api/extractions/stream': extract,
  });

const renderAndExtract = async (initialTemplateId: string | undefined = TEMPLATE_ID) => {
  const rendered = renderWithProviders(<ExtractPage initialTemplateId={initialTemplateId} />);
  await screen.findByRole('option', { name: 'MPF Enrolment' });
  await rendered.user.upload(screen.getByLabelText('Filled form'), FILLED_FORM);
  await rendered.user.click(screen.getByRole('button', { name: 'Extract values' }));
  return rendered;
};

const currentStep = (): HTMLElement =>
  within(screen.getByRole('region', { name: 'Progress' })).getByRole('listitem', { current: 'step' });

const readJsonOutput = (): unknown =>
  JSON.parse((screen.getByRole('textbox', { name: 'Extracted values as JSON' }) as HTMLTextAreaElement).value);

describe('ExtractPage', () => {
  it('needs both a template and a file before extracting', async () => {
    mockExtractionBackend();
    const { user } = renderWithProviders(<ExtractPage />);
    const extractButton = screen.getByRole('button', { name: 'Extract values' });

    await screen.findByRole('option', { name: 'MPF Enrolment' });
    expect(extractButton).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('Template'), 'MPF Enrolment');
    expect(extractButton).toBeDisabled();

    await user.upload(screen.getByLabelText('Filled form'), FILLED_FORM);
    expect(extractButton).toBeEnabled();
  });

  it('sends the template and file, then summarises the result', async () => {
    const { calls } = mockExtractionBackend();

    await renderAndExtract();

    expect(
      await screen.findByText('Read 3 fields: 1 confirmed, 1 need review, 1 empty. Took 8.2s in total.'),
    ).toBeInTheDocument();
    const extractCall = calls.find((call) => call.path === '/api/extractions/stream');
    const body = extractCall?.body;
    expect(body).toBeInstanceOf(FormData);
    expect(body instanceof FormData && body.get('templateId')).toBe(TEMPLATE_ID);
    expect(screen.getByRole('img', { name: /Filled form lined up with the template/ })).toHaveAttribute(
      'src',
      RESULT_IMAGE_DATA_URL,
    );
  });

  it('shows the area each value was read from in its row', async () => {
    mockExtractionBackend();
    await renderAndExtract();

    expect(await screen.findByRole('img', { name: 'Area read for 姓名 Full Name' })).toHaveAttribute(
      'src',
      NAME_CROP_IMAGE_DATA_URL,
    );
    expect(screen.getByRole('img', { name: 'Area read for 电话 Phone' })).toHaveAttribute(
      'src',
      PHONE_CROP_IMAGE_DATA_URL,
    );
    expect(screen.getByRole('img', { name: 'Area read for signed_date' })).toHaveAttribute(
      'src',
      DATE_CROP_IMAGE_DATA_URL,
    );
  });

  it('offers the straightening comparison only when the backend sends it', async () => {
    mockExtractionBackend();
    await renderAndExtract();
    await screen.findByText(/^Read 3 fields/);

    expect(screen.queryByRole('button', { name: 'Compare straightening' })).not.toBeInTheDocument();
  });

  it('compares each page before and after straightening, without the field boxes', async () => {
    mockExtractionBackend(streamResult(tiltedScanExtractionResult));
    const { user } = await renderAndExtract();
    const toggle = await screen.findByRole('button', { name: 'Compare straightening' });
    const pageSwitcher = screen.getByRole('group', { name: 'Form pages' });

    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Before: as uploaded')).toBeInTheDocument();
    expect(screen.getByText('After: straightened')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /page 1 as it was uploaded/ })).toHaveAttribute(
      'src',
      UPLOADED_IMAGE_DATA_URL,
    );
    expect(screen.getByRole('img', { name: /page 1 after it was straightened/ })).toHaveAttribute(
      'src',
      STRAIGHTENED_IMAGE_DATA_URL,
    );
    expect(screen.getByText('Turned 0.6° clockwise to straighten it.')).toBeInTheDocument();
    expect(screen.queryAllByRole('button', { name: /Go to this value/ })).toHaveLength(0);

    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 2' }));

    expect(screen.getByRole('img', { name: /page 2 as it was uploaded/ })).toHaveAttribute(
      'src',
      SECOND_UPLOADED_IMAGE_DATA_URL,
    );
    expect(screen.getByRole('img', { name: /page 2 after it was straightened/ })).toHaveAttribute(
      'src',
      SECOND_STRAIGHTENED_IMAGE_DATA_URL,
    );
    expect(screen.getByText('Turned 0.35° anticlockwise to straighten it.')).toBeInTheDocument();
  });

  it('says when a scan was already level', async () => {
    mockExtractionBackend(streamResult(levelScanExtractionResult));
    const { user } = await renderAndExtract();

    await user.click(await screen.findByRole('button', { name: 'Compare straightening' }));

    expect(
      screen.getByRole('img', { name: 'Filled form as it was uploaded, before it was straightened' }),
    ).toHaveAttribute('src', UPLOADED_IMAGE_DATA_URL);
    expect(
      screen.getByRole('img', {
        name: 'Filled form after it was straightened, before it was lined up with the template',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Already level, so it wasn't turned.")).toBeInTheDocument();
  });

  it('returns to the lined-up scan when the straightening comparison is turned off', async () => {
    mockExtractionBackend(streamResult(levelScanExtractionResult));
    const { user } = await renderAndExtract();
    const straighteningToggle = await screen.findByRole('button', { name: 'Compare straightening' });

    await user.click(straighteningToggle);
    await user.click(straighteningToggle);

    expect(straighteningToggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('img', { name: /Filled form lined up with the template/ })).toHaveAttribute(
      'src',
      RESULT_IMAGE_DATA_URL,
    );
    expect(screen.getAllByRole('button', { name: /Go to this value/ }).length).toBeGreaterThan(0);
  });

  it('shows the ticked option of a choice field as its value', async () => {
    const choiceResult: ExtractionResult = {
      ...extractionResult,
      values: { bank_account_type: 'Joint 聯名' },
      fields: [
        {
          fieldId: 'field-account-type',
          key: 'bank_account_type',
          label: 'Bank Account Type 銀行帳戶類別',
          fieldType: 'choice',
          pageIndex: 0,
          box: { x: 200, y: 700, width: 434, height: 34 },
          cropImageDataUrl: NAME_CROP_IMAGE_DATA_URL,
          value: 'Joint 聯名',
          confidence: 1,
          status: 'confirmed',
          readings: [],
          readDurationMs: 0,
        },
      ],
    };
    mockExtractionBackend(streamResult(choiceResult));

    await renderAndExtract();

    expect(await screen.findByLabelText('Bank Account Type 銀行帳戶類別')).toHaveValue('Joint 聯名');
    expect(readJsonOutput()).toMatchObject({ values: { bank_account_type: 'Joint 聯名' } });
  });

  it('shows whether each signature box was signed, without a value to edit or export', async () => {
    const signatureField = (key: string, status: 'confirmed' | 'empty'): ExtractedField => ({
      fieldId: `field-${key}`,
      key,
      label: key,
      fieldType: 'signature',
      pageIndex: 0,
      box: { x: 200, y: 1240, width: 600, height: 72 },
      cropImageDataUrl: DATE_CROP_IMAGE_DATA_URL,
      value: '',
      confidence: 1,
      status,
      readings: [],
      readDurationMs: 0,
    });
    mockExtractionBackend(
      streamResult({
        ...extractionResult,
        values: { applicantSignature: '', witnessSignature: '' },
        fields: [signatureField('applicantSignature', 'confirmed'), signatureField('witnessSignature', 'empty')],
      }),
    );

    await renderAndExtract();

    const applicantSignature = await screen.findByRole('textbox', { name: 'applicantSignature' });
    expect(applicantSignature).toHaveValue('Signed');
    expect(applicantSignature).toHaveAttribute('readonly');
    expect(screen.getByRole('textbox', { name: 'witnessSignature' })).toHaveValue('Not signed');
    expect(
      screen.getByRole('button', { name: 'witnessSignature: Not signed, Empty. Go to this value.' }),
    ).toBeInTheDocument();
    expect(readJsonOutput()).toMatchObject({ values: { applicantSignature: '', witnessSignature: '' } });
  });

  it('shows each value with its status, model, confidence and read time', async () => {
    mockExtractionBackend();
    await renderAndExtract();

    const phoneInput = await screen.findByRole('textbox', { name: '电话 Phone' });
    expect(phoneInput).toHaveValue('9123 4567');
    expect(phoneInput).toHaveAccessibleDescription('phone Confidence 62% Read in 3.4s');
    const phoneRow = phoneInput.closest('li');
    if (!phoneRow) {
      throw new Error('Phone row not found');
    }
    expect(within(phoneRow).getByText('Needs review')).toBeInTheDocument();
    expect(within(phoneRow).getByText('trained-paddleV6-model')).toBeInTheDocument();

    const emptyInput = screen.getByRole('textbox', { name: 'signed_date' });
    expect(emptyInput).toHaveAccessibleDescription('signed_date Confidence —');
  });

  it('shows what the box classifier saw in place of the values, only when asked', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();
    const boxCheckButton = await screen.findByRole('button', { name: 'Box check' });

    expect(boxCheckButton).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { level: 2, name: 'Extracted values' })).toBeInTheDocument();
    expect(screen.queryByText(/Crossed out/)).not.toBeInTheDocument();

    await user.click(boxCheckButton);

    expect(boxCheckButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('heading', { level: 2, name: 'Extracted values' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '电话 Phone' })).not.toBeInTheDocument();
    const table = screen.getByRole('table', {
      name: "Box check (experimental, doesn't change the result)",
    });
    const rows = within(table)
      .getAllByRole('row')
      .map((row) => Array.from((row as HTMLTableRowElement).cells, (cell) => cell.textContent));
    expect(rows).toEqual([
      ['Field', 'Value read', 'Box classifier saw'],
      ['姓名 Full Name', '陈大文', 'Written (99%) · Chinese (96%)'],
      ['电话 Phone', '9123 4567', 'Crossed out (81%)'],
      ['signed_date', '(blank)', '—'],
    ]);

    await user.click(boxCheckButton);

    expect(screen.queryByRole('table', { name: /Box check/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '电话 Phone' })).toHaveValue('9123 4567');
  });

  it('has no box check button when no field has a box check', async () => {
    const fieldsWithoutBoxCheck = extractionResult.fields.map((field) => ({ ...field, boxCheck: undefined }));
    mockExtractionBackend(streamResult({ ...extractionResult, fields: fieldsWithoutBoxCheck }));

    await renderAndExtract();

    expect(await screen.findByRole('textbox', { name: '电话 Phone' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Box check' })).not.toBeInTheDocument();
  });

  it('shows how the lines of writing were found in place of the values, only when asked', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();
    const lineDetectionButton = await screen.findByRole('button', { name: 'Line detection' });

    expect(lineDetectionButton).toHaveAttribute('aria-pressed', 'false');

    await user.click(lineDetectionButton);

    expect(lineDetectionButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('textbox', { name: '电话 Phone' })).not.toBeInTheDocument();
    const table = screen.getByRole('table', { name: "Line detection (doesn't change the result)" });
    expect(within(table).getByRole('img', { name: 'Area read for 姓名 Full Name' })).toHaveAttribute(
      'src',
      NAME_CROP_IMAGE_DATA_URL,
    );
    expect(within(table).getByText('2 lines, 3 text areas.')).toBeInTheDocument();

    await user.click(lineDetectionButton);

    expect(screen.queryByRole('table', { name: /Line detection/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '电话 Phone' })).toHaveValue('9123 4567');
  });

  it('shows one check at a time, switching straight from the box check to line detection', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();

    await user.click(await screen.findByRole('button', { name: 'Box check' }));
    await user.click(screen.getByRole('button', { name: 'Line detection' }));

    expect(screen.getByRole('button', { name: 'Box check' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('table', { name: /Box check/ })).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: /Line detection/ })).toBeInTheDocument();
  });

  it('has no line detection button when no field was split into lines', async () => {
    const fieldsWithoutLines = extractionResult.fields.map((field) => ({ ...field, writingLines: undefined }));
    mockExtractionBackend(streamResult({ ...extractionResult, fields: fieldsWithoutLines }));

    await renderAndExtract();

    expect(await screen.findByRole('button', { name: 'Box check' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Line detection' })).not.toBeInTheDocument();
  });

  it('says when the comb model did not answer and another model read the value', async () => {
    const [nameField, ...otherFields] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Name field not found');
    }
    const fellBack: ExtractedField = {
      ...nameField,
      readings: nameField.readings.map((reading) => ({ ...reading, fellBackFrom: 'omlx-comb' })),
    };
    mockExtractionBackend(streamResult({ ...extractionResult, fields: [fellBack, ...otherFields] }));
    await renderAndExtract();

    const nameInput = await screen.findByRole('textbox', { name: '姓名 Full Name' });
    expect(nameInput).toHaveAccessibleDescription(
      "full_name Confidence 98% Read in 2.9s comb-cell-model didn't answer, so trained-paddleV6-model read it.",
    );
  });

  it('says why a value does not fit its format, until the value is corrected', async () => {
    const [nameField, ...otherFields] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Name field not found');
    }
    const misreadHkid: ExtractedField = {
      ...nameField,
      value: 'N3699063',
      status: 'review',
      formatProblem: 'invalidHkid',
    };
    mockExtractionBackend(streamResult({ ...extractionResult, fields: [misreadHkid, ...otherFields] }));
    const { user } = await renderAndExtract();

    const nameInput = await screen.findByRole('textbox', { name: '姓名 Full Name' });
    expect(nameInput).toHaveAccessibleDescription(
      'full_name Confidence 98% Not a valid HKID number. Read in 2.9s',
    );
    expect(readJsonOutput()).toMatchObject({
      fields: expect.arrayContaining([
        expect.objectContaining({ key: 'full_name', formatProblem: 'invalidHkid' }),
      ]),
    });

    await user.clear(nameInput);
    await user.type(nameInput, 'N369900(3)');

    expect(nameInput).toHaveAccessibleDescription('full_name Confidence 98% Read in 2.9s');
    expect(readJsonOutput()).toMatchObject({
      fields: expect.arrayContaining([expect.objectContaining({ key: 'full_name', formatProblem: null })]),
    });
  });

  it('jumps from a box on the preview to its value', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();

    await user.click(
      await screen.findByRole('button', { name: '电话 Phone: 9123 4567, Needs review. Go to this value.' }),
    );

    expect(screen.getByRole('textbox', { name: '电话 Phone' })).toHaveFocus();
    expect(
      screen.getByRole('button', { name: 'signed_date: (blank), Empty. Go to this value.' }),
    ).toBeInTheDocument();
  });

  it('updates the JSON and marks the field as edited when a value is corrected', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();

    const phoneInput = await screen.findByRole('textbox', { name: '电话 Phone' });
    await user.clear(phoneInput);
    await user.type(phoneInput, '9123 4568');

    expect(within(phoneInput.closest('li') ?? document.body).getByText('Edited')).toBeInTheDocument();
    expect(readJsonOutput()).toMatchObject({
      templateId: TEMPLATE_ID,
      values: { full_name: '陈大文', phone: '9123 4568', signed_date: '' },
      fields: expect.arrayContaining([expect.objectContaining({ key: 'phone', status: 'edited' })]),
    });
  });

  it('copies the JSON and reports the outcome', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();
    const writeText = jest.spyOn(navigator.clipboard, 'writeText');

    await user.click(await screen.findByRole('button', { name: 'Copy JSON' }));

    expect(await screen.findByText('JSON copied to the clipboard.')).toBeInTheDocument();
    expect(JSON.parse(String(writeText.mock.calls[0]?.[0]))).toEqual(readJsonOutput());

    writeText.mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy JSON' }));
    expect(await screen.findByText(/Couldn't copy automatically/)).toBeInTheDocument();
  });

  it('downloads the JSON as a file', async () => {
    mockExtractionBackend();
    const { user } = await renderAndExtract();
    const createObjectUrl = jest.fn(() => 'blob:extraction');
    const revokeObjectUrl = jest.fn();
    Object.assign(URL, { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    await user.click(await screen.findByRole('button', { name: 'Download JSON' }));

    expect(createObjectUrl).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:extraction');
  });

  it('warns when the scan could not be aligned to the template', async () => {
    mockExtractionBackend(
      streamResult({
        ...extractionResult,
        pages: extractionResult.pages.map((page) => ({ ...page, isAligned: false })),
      }),
    );

    await renderAndExtract();

    expect(await screen.findByText(/couldn't be lined up with the template/)).toBeInTheDocument();
  });

  it('shows a multi-page result one page at a time, with only that page’s values', async () => {
    mockExtractionBackend(streamResult(twoPageExtractionResult));
    const { user } = await renderAndExtract();
    const pageSwitcher = await screen.findByRole('group', { name: 'Form pages' });
    const signedDateBox = { name: 'signed_date: (blank), Empty. Go to this value.' };

    expect(within(pageSwitcher).getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('img', { name: /page 1 lined up/ })).toHaveAttribute('src', RESULT_IMAGE_DATA_URL);
    expect(screen.queryByRole('button', signedDateBox)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Page 1' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '姓名 Full Name' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'signed_date' })).not.toBeInTheDocument();

    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 2' }));

    expect(screen.getByRole('img', { name: /page 2 lined up/ })).toHaveAttribute('src', SECOND_RESULT_IMAGE_DATA_URL);
    expect(screen.getByRole('button', signedDateBox)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^姓名 Full Name:/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Page 2' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'signed_date' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '姓名 Full Name' })).not.toBeInTheDocument();
  });

  it('keeps a value edited on one page when coming back from another', async () => {
    mockExtractionBackend(streamResult(twoPageExtractionResult));
    const { user } = await renderAndExtract();
    const pageSwitcher = await screen.findByRole('group', { name: 'Form pages' });
    const phoneInput = await screen.findByRole('textbox', { name: '电话 Phone' });

    await user.clear(phoneInput);
    await user.type(phoneInput, '9123 4568');
    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 2' }));
    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 1' }));

    expect(screen.getByRole('textbox', { name: '电话 Phone' })).toHaveValue('9123 4568');
    expect(readJsonOutput()).toMatchObject({ values: { phone: '9123 4568', signed_date: '' } });
  });

  it('shows the box check of the current page only, following the page shown', async () => {
    mockExtractionBackend(streamResult(twoPageExtractionResult));
    const { user } = await renderAndExtract();
    const pageSwitcher = await screen.findByRole('group', { name: 'Form pages' });

    await user.click(await screen.findByRole('button', { name: 'Box check' }));

    expect(screen.getByRole('rowheader', { name: '电话 Phone' })).toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: 'signed_date' })).not.toBeInTheDocument();

    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 2' }));

    expect(screen.getByRole('rowheader', { name: 'signed_date' })).toBeInTheDocument();
    expect(screen.queryByRole('rowheader', { name: '电话 Phone' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Box check' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('names the pages that could not be aligned', async () => {
    mockExtractionBackend(streamResult(twoPageExtractionResult));

    await renderAndExtract();

    expect(await screen.findByText(/^Page 2 of the scan couldn't be lined up/)).toBeInTheDocument();
  });

  it('labels a scan without some form pages by the form page numbers', async () => {
    mockExtractionBackend(streamResult(reorderedScanExtractionResult));
    const { user } = await renderAndExtract();
    const pageSwitcher = await screen.findByRole('group', { name: 'Form pages' });
    const pageButtons = within(pageSwitcher).getAllByRole('button');

    expect(pageButtons.map((button) => button.textContent)).toEqual(['Page 1', 'Page 3']);
    expect(screen.getByRole('heading', { level: 3, name: 'Page 1' })).toBeInTheDocument();
    expect(screen.getByText(/^Page 2 of the scan couldn't be lined up/)).toBeInTheDocument();

    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 3' }));

    expect(screen.getByRole('img', { name: /page 3 lined up/ })).toHaveAttribute('src', SECOND_RESULT_IMAGE_DATA_URL);
    expect(screen.getByRole('button', { name: 'signed_date: (blank), Empty. Go to this value.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Page 3' })).toBeInTheDocument();
  });

  it('names the form page missing from the scan', async () => {
    mockExtractionBackend(respondWith({ code: 'missing_form_pages', message: 'x', pageNumbers: [2] }, 422));

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^The scan is missing page 2 of the form, which has fields/,
    );
  });

  it('names every form page missing from the scan', async () => {
    mockExtractionBackend(respondWith({ code: 'missing_form_pages', message: 'x', pageNumbers: [2, 4, 5] }, 422));

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toHaveTextContent(/^The scan is missing pages 2, 4, and 5 of the form/);
  });

  it('shows progress while reading', async () => {
    mockExtractionBackend(neverResolve);
    await renderAndExtract();

    expect(screen.getByText(/Reading handwriting/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Extracting…' })).toBeDisabled();
  });

  it('shows the form straight away and fills in each value as soon as it is read', async () => {
    const [nameField, phoneField, dateField] = extractionResult.fields;
    if (!nameField || !phoneField || !dateField) {
      throw new Error('Fixture fields not found');
    }
    const response = createStreamedResponse();
    mockExtractionBackend(response.handler);
    await renderAndExtract();

    response.send(toStartedEvent(extractionResult));

    expect(await screen.findByText('Read 0 of 3 fields so far…')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Filled form lined up with the template/ })).toHaveAttribute(
      'src',
      RESULT_IMAGE_DATA_URL,
    );
    expect(screen.getAllByText('Reading…')).toHaveLength(3);
    expect(screen.queryAllByRole('button', { name: /Go to this value/ })).toHaveLength(0);
    expect(screen.queryByRole('textbox', { name: 'Extracted values as JSON' })).not.toBeInTheDocument();

    response.send(toFieldEvent(phoneField));

    expect(await screen.findByRole('textbox', { name: '电话 Phone' })).toHaveValue('9123 4567');
    expect(screen.getByText('Read 1 of 3 fields so far…')).toBeInTheDocument();
    expect(screen.getAllByText('Reading…')).toHaveLength(2);
    expect(
      screen.getByRole('button', { name: '电话 Phone: 9123 4567, Needs review. Go to this value.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Extracting…' })).toBeDisabled();

    response.send(toFieldEvent(nameField), toFieldEvent(dateField), { kind: 'finished', durationMs: 8150 });
    response.end();

    expect(
      await screen.findByText('Read 3 fields: 1 confirmed, 1 need review, 1 empty. Took 8.2s in total.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/so far/)).not.toBeInTheDocument();
    expect(screen.queryByText('Reading…')).not.toBeInTheDocument();
    expect(readJsonOutput()).toMatchObject({ durationMs: 8150 });
    expect(screen.getByRole('button', { name: 'Extract values' })).toBeEnabled();
  });

  it('announces only the finished summary, not every field read', async () => {
    const response = createStreamedResponse();
    mockExtractionBackend(response.handler);
    await renderAndExtract();

    response.send(toStartedEvent(extractionResult));
    await screen.findByText('Read 0 of 3 fields so far…');

    const statusRegions = screen.getAllByRole('status');
    expect(statusRegions.map((region) => region.textContent)).toEqual([
      expect.stringMatching(/^Reading handwriting/),
      'Step 1 of 7: Upload',
      '',
    ]);
  });

  it('shows each step of the work as the server reports it, with the fields read', async () => {
    const [nameField] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Fixture field not found');
    }
    const response = createStreamedResponse();
    mockExtractionBackend(response.handler);
    await renderAndExtract();
    const progressBar = screen.getByRole('progressbar', { name: 'Progress' });

    expect(currentStep()).toHaveTextContent('Upload');
    expect(progressBar).toHaveAttribute('aria-valuetext', '0% done');

    response.send(...STEPS_BEFORE_STARTED);
    expect(await screen.findByText('Step 4 of 7: Line up')).toBeInTheDocument();
    expect(currentStep()).toHaveTextContent('Line up in progress');

    response.send(toStartedEvent(extractionResult), ...STEPS_BEFORE_FIELDS, toFieldEvent(nameField));
    expect(await screen.findByText('1 of 3')).toBeInTheDocument();
    expect(currentStep()).toHaveTextContent('Read fields 1 of 3 in progress');
    expect(progressBar).toHaveAttribute('aria-valuetext', '89% done');

    response.send({ kind: 'finished', durationMs: 8150 });
    response.end();
    expect(await screen.findByText('Step 7 of 7: Done')).toBeInTheDocument();
    expect(progressBar).toHaveAttribute('aria-valuetext', '100% done');
    expect(screen.getByText('Done').closest('li')).toHaveTextContent('Done finished');
  });

  it('shows the step the work stopped at when the scan cannot be used', async () => {
    mockExtractionBackend(
      streamEvents([
        { kind: 'step', step: 'straightening' },
        { kind: 'step', step: 'matchingPages' },
        {
          kind: 'failed',
          status: 422,
          error: { code: 'missing_form_pages', message: 'missing', pageNumbers: [2] },
        },
      ]),
    );

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Stopped at step 3 of 7: Match pages')).toBeInTheDocument();
    expect(screen.getByText('Match pages').closest('li')).toHaveTextContent('Match pages stopped');
    expect(screen.getByText('Line up').closest('li')).toHaveTextContent('Line up not started');
  });

  it('replaces the values read so far with the reason when reading stops part-way', async () => {
    const [nameField] = extractionResult.fields;
    if (!nameField) {
      throw new Error('Fixture field not found');
    }
    mockExtractionBackend(
      streamEvents([
        toStartedEvent(extractionResult),
        toFieldEvent(nameField),
        { kind: 'failed', status: 503, error: { code: 'ocr_engine_unavailable', message: 'down' } },
      ]),
    );

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toHaveTextContent(/OCR model isn't available/);
    expect(screen.queryByRole('textbox', { name: '姓名 Full Name' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Extract values' })).toBeEnabled();
  });

  it('says the server could not be reached when the connection drops part-way', async () => {
    const response = createStreamedResponse();
    mockExtractionBackend(response.handler);
    await renderAndExtract();

    response.send(toStartedEvent(extractionResult));
    await screen.findByText('Read 0 of 3 fields so far…');
    response.dropConnection();

    expect(await screen.findByRole('alert')).toHaveTextContent(/server can't be reached/);
  });

  it('says the server could not be reached when the stream ends before the last field', async () => {
    mockExtractionBackend(streamEvents([toStartedEvent(extractionResult)]));

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toHaveTextContent(/server can't be reached/);
  });

  it.each([
    ['a line that is not JSON', streamText('\nnot json\n')],
    ['an event it does not know', streamEvents([{ kind: 'paused' }])],
    ['no body at all', respondWith({ templateId: TEMPLATE_ID })],
  ])('reports an unexpected response when the server sends %s', async (_description, extract) => {
    mockExtractionBackend(extract);

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toHaveTextContent(/unexpected response/);
  });

  it('explains when the OCR engine is unavailable', async () => {
    mockExtractionBackend(respondWith({ code: 'ocr_engine_unavailable', message: 'down' }, 503));

    await renderAndExtract();

    expect(await screen.findByRole('alert')).toHaveTextContent(/OCR model isn't available/);
  });

  it('points to template creation when there are no templates', async () => {
    mockFetch({ 'GET /api/templates': respondWith([]) });

    renderWithProviders(<ExtractPage />);

    expect(await screen.findByRole('link', { name: 'Create one from a blank form.' })).toHaveAttribute(
      'href',
      '#/templates/new',
    );
  });

  it('shows an error when templates cannot be loaded', async () => {
    mockFetch({ 'GET /api/templates': () => ({ status: 500 }) });

    renderWithProviders(<ExtractPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.');
  });
});
