import { fireEvent, screen, within } from '@testing-library/react';
import { z } from 'zod';
import { formFormatSchema, templateFieldSchema } from '../../api/schemas';
import {
  DRAFT_ID,
  TEMPLATE_ID,
  draft,
  draftWithChoice,
  makeFile,
  memberAccountFormat,
  nameField,
  phoneField,
  template,
  twoPageDraft,
} from '../../test/fixtures';
import { mockFetch, neverResolve, parseJsonBody, respondWith } from '../../test/mockFetch';
import { renderWithProviders } from '../../test/renderWithProviders';
import { KEYBOARD_STEP_PX } from './EditableFieldBox';
import { TemplateEditorPage } from './TemplateEditorPage';

const BLANK_FORM = makeFile('blank.png', 'image/png');
const TEMPLATE_PATH = `/api/templates/${TEMPLATE_ID}`;

const mockNewTemplateBackend = () =>
  mockFetch({
    'POST /api/templates/drafts': respondWith(draft),
    'POST /api/templates': respondWith(template, 201),
    [`PUT ${TEMPLATE_PATH}`]: respondWith(template),
  });

const getFieldRow = (name: string) => screen.getByRole('group', { name });

const templateInputSchema = z.object({
  formats: z.array(formFormatSchema),
  fields: z.array(templateFieldSchema),
});

const uploadBlankForm = async (user: ReturnType<typeof renderWithProviders>['user']) => {
  await user.upload(screen.getByLabelText('Blank form'), BLANK_FORM);
  await screen.findByText(/Detected 2 fields/);
};

describe('TemplateEditorPage — new template', () => {
  it('uploads the blank form and shows the detected fields on the preview', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'New template' })).toHaveFocus();
    await uploadBlankForm(user);

    expect(calls[0]?.body).toBeInstanceOf(FormData);
    expect(screen.getByRole('img', { name: /Blank form with the detected field areas/ })).toHaveAttribute(
      'src',
      `/api/templates/drafts/${DRAFT_ID}/pages/0/image`,
    );
    expect(screen.getByRole('button', { name: 'Field box: 姓名 Full Name (full_name), Text' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2 fields' })).toBeInTheDocument();
  });

  it('explains the box colours with a legend of every field type', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);

    const legend = screen.getByRole('list', { name: 'Box colours by field type' });

    expect(within(legend).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Text',
      'Number',
      'Date',
      'Choice',
      'Signature',
    ]);
  });

  it('shows progress while fields are being detected', async () => {
    mockFetch({ 'POST /api/templates/drafts': neverResolve });
    const { user } = renderWithProviders(<TemplateEditorPage />);

    await user.upload(screen.getByLabelText('Blank form'), BLANK_FORM);

    expect(await screen.findByText(/Detecting fields/)).toBeInTheDocument();
    expect(screen.getByText('Selected: blank.png')).toBeInTheDocument();
  });

  it('rejects unsupported and oversized files before uploading', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />, {
      userEventOptions: { applyAccept: false },
    });
    const input = screen.getByLabelText('Blank form');

    await user.upload(input, makeFile('notes.txt', 'text/plain'));
    expect(screen.getByRole('alert')).toHaveTextContent("This file type isn't supported.");
    expect(input).toHaveAttribute('aria-invalid', 'true');

    await user.upload(input, makeFile('huge.pdf', 'application/pdf', 21 * 1024 * 1024));
    expect(screen.getByRole('alert')).toHaveTextContent('This file is larger than 20 MB.');
    expect(calls).toHaveLength(0);
  });

  it('shows the server error when the form cannot be read', async () => {
    mockFetch({
      'POST /api/templates/drafts': respondWith({ code: 'unsupported_file', message: 'bad' }, 422),
    });
    const { user } = renderWithProviders(<TemplateEditorPage />);

    await user.upload(screen.getByLabelText('Blank form'), BLANK_FORM);

    expect(await screen.findByRole('alert')).toHaveTextContent("couldn't be read as an image or PDF");
  });

  it('blocks saving until the name and keys are valid, then saves and switches to updates', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);

    const keyInput = within(getFieldRow('姓名 Full Name')).getByLabelText('JSON key');
    await user.clear(keyInput);
    await user.type(keyInput, 'Full Name');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    const summary = screen.getByRole('alert', { name: 'Fix these problems before saving' });
    expect(summary).toHaveFocus();
    expect(within(summary).getByRole('link', { name: 'Enter a template name.' })).toHaveAttribute(
      'href',
      '#template-name',
    );
    expect(keyInput).toHaveAccessibleDescription(/Use letters, numbers and underscores, starting with a lowercase letter/);
    expect(calls.filter((call) => call.path === '/api/templates')).toHaveLength(0);

    await user.clear(keyInput);
    await user.type(keyInput, 'full_name');
    await user.type(screen.getByLabelText('Template name'), '  MPF Enrolment ');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    expect(await screen.findByText(/Template saved at/)).toBeInTheDocument();
    const createCall = calls.find((call) => call.path === '/api/templates');
    expect(parseJsonBody(createCall)).toMatchObject({ name: 'MPF Enrolment', draftId: DRAFT_ID });
    expect(screen.getByRole('link', { name: 'Extract with this template' })).toHaveAttribute(
      'href',
      `#/extract/${TEMPLATE_ID}`,
    );

    await user.click(screen.getByRole('button', { name: 'Save template' }));
    await screen.findByText(/Template saved at/);
    expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
  });

  it('shows a save error from the server', async () => {
    mockFetch({
      'POST /api/templates/drafts': respondWith(draft),
      'POST /api/templates': respondWith({ code: 'field_outside_image', message: 'x' }, 422),
    });
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);

    await user.type(screen.getByLabelText('Template name'), 'MPF');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('A field box goes outside the form image.');
  });
});

describe('TemplateEditorPage — editing fields', () => {
  it('moves a box with arrow keys and resizes it with Shift + arrow keys', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const box = screen.getByRole('button', { name: 'Field box: 姓名 Full Name (full_name), Text' });
    const row = getFieldRow('姓名 Full Name');

    box.focus();
    await user.keyboard('{ArrowRight}{Shift>}{ArrowDown}{/Shift}{Enter}');

    expect(box).toHaveAttribute('aria-pressed', 'true');
    expect(within(row).getByLabelText('Left')).toHaveValue(384 + KEYBOARD_STEP_PX);
    expect(within(row).getByLabelText('Height')).toHaveValue(75 + KEYBOARD_STEP_PX);
    expect(box).toHaveAccessibleDescription(/use the arrow keys to move it/);
  });

  it('converts drag distance from screen pixels to image pixels', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    jest
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ width: 827 } as DOMRect);
    const box = screen.getByRole('button', { name: 'Field box: 电话 Phone (phone), Number' });

    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 10, clientY: 5, pointerId: 1 });
    fireEvent.pointerUp(box, { pointerId: 1 });

    expect(within(getFieldRow('电话 Phone')).getByLabelText('Left')).toHaveValue(348);
    expect(within(getFieldRow('电话 Phone')).getByLabelText('Top')).toHaveValue(492);
  });

  it('moves and resizes a box by dragging', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const box = screen.getByRole('button', { name: 'Field box: 电话 Phone (phone), Number' });
    const row = getFieldRow('电话 Phone');

    fireEvent.pointerDown(box, { clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 130, clientY: 80, pointerId: 1 });
    fireEvent.pointerUp(box, { pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 500, clientY: 500, pointerId: 1 });

    expect(within(row).getByLabelText('Left')).toHaveValue(358);
    expect(within(row).getByLabelText('Top')).toHaveValue(462);

    const handle = box.querySelector('.field-box__resize-handle');
    if (!handle) {
      throw new Error('Resize handle not found');
    }
    fireEvent.pointerDown(handle, { clientX: 0, clientY: 0, pointerId: 2 });
    fireEvent.pointerMove(handle, { clientX: -100, clientY: 14, pointerId: 2 });
    fireEvent.pointerCancel(handle, { pointerId: 2 });

    expect(within(row).getByLabelText('Width')).toHaveValue(1103);
    expect(within(row).getByLabelText('Height')).toHaveValue(100);
  });

  it('edits label, type and exact position from the field panel', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const row = getFieldRow('电话 Phone');

    await user.selectOptions(within(row).getByLabelText('Type'), 'Date');
    const leftInput = within(row).getByLabelText('Left');
    await user.clear(leftInput);
    await user.type(leftInput, '400');
    await user.clear(within(row).getByLabelText('Label'));
    await user.type(within(row).getByLabelText('Label'), 'Mobile');

    const renamedRow = getFieldRow('Mobile');
    expect(within(renamedRow).getByLabelText('Type')).toHaveValue('date');
    expect(within(renamedRow).getByLabelText('Left')).toHaveValue(400);
    expect(renamedRow.closest('li')).toHaveClass('field-row--selected');
    expect(screen.getByRole('button', { name: 'Field box: Mobile (phone), Date' })).toBeInTheDocument();
  });

  it('turns a field into a choice whose options can be added, renamed and removed', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const row = getFieldRow('电话 Phone');

    await user.selectOptions(within(row).getByLabelText('Type'), 'Choice');

    const options = within(row).getByRole('group', { name: 'Options' });
    expect(options).toHaveAccessibleDescription('The extracted value is the text of the ticked option.');
    expect(within(options).getByLabelText('Option text')).toHaveValue('电话 Phone');
    expect(within(options).queryByRole('button', { name: /Remove option/ })).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Option box: 电话 Phone for 电话 Phone (phone)' }),
    ).toBeInTheDocument();

    await user.click(within(options).getByRole('button', { name: 'Add option' }));
    const newOption = within(options).getByRole('group', { name: 'Option 2' });
    expect(within(newOption).getByLabelText('Option text')).toHaveFocus();
    await user.type(within(newOption).getByLabelText('Option text'), 'Fax');
    expect(
      screen.getByRole('button', { name: 'Option box: Fax for 电话 Phone (phone)' }),
    ).toBeInTheDocument();

    await user.click(within(options).getByRole('button', { name: 'Remove option Fax' }));
    expect(within(options).getByRole('button', { name: 'Add option' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Option box: Fax/ })).not.toBeInTheDocument();

    await user.selectOptions(within(row).getByLabelText('Type'), 'Text');
    expect(within(row).queryByRole('group', { name: 'Options' })).not.toBeInTheDocument();
    expect(within(row).getByLabelText('Left')).toHaveValue(328);
  });

  it('moves a detected option box and saves the choice with its options', async () => {
    const { calls } = mockFetch({
      'POST /api/templates/drafts': respondWith(draftWithChoice),
      'POST /api/templates': respondWith(template, 201),
    });
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const jointBox = screen.getByRole('button', {
      name: 'Option box: Joint 聯名 for Bank Account Type 銀行帳戶類別 (bank_account_type)',
    });

    jointBox.focus();
    await user.keyboard('{ArrowDown}');
    const jointOption = within(getFieldRow('Bank Account Type 銀行帳戶類別')).getByRole('group', {
      name: 'Joint 聯名',
    });
    const leftInput = within(jointOption).getByLabelText('Left');
    await user.clear(leftInput);
    await user.type(leftInput, '650');
    await user.type(screen.getByLabelText('Template name'), 'Direct debit');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    const createCall = calls.find((call) => call.path === '/api/templates');
    expect(parseJsonBody(createCall)).toMatchObject({
      fields: [
        { key: 'full_name' },
        {
          key: 'bank_account_type',
          fieldType: 'choice',
          box: { x: 200, y: 700, width: 484, height: 39 },
          options: [
            { label: 'Personal 個人', box: { x: 200, y: 700, width: 34, height: 34 } },
            { label: 'Joint 聯名', box: { x: 650, y: 705, width: 34, height: 34 } },
          ],
        },
      ],
    });
  });

  it('saves a format for each field, offering only the formats that suit its type', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const nameRow = getFieldRow('姓名 Full Name');
    const phoneRow = getFieldRow('电话 Phone');
    const optionNames = (select: HTMLElement) =>
      within(select).getAllByRole('option').map((option) => option.textContent);

    expect(optionNames(within(nameRow).getByLabelText('Format'))).toEqual([
      'None',
      'Digits only',
      'Bank number',
      'Branch number',
      'HKID number',
      'ID or passport number',
      'eMPF ID',
      'eMPF employer ID',
      'eMPF member ID',
      'Account number',
      'Email address',
      'Hong Kong phone number',
      'Mainland China phone number',
      'Phone number',
      'Reference number',
      'Chinese name',
      'English name',
      'AWD ID',
      'ISCEE number',
    ]);
    expect(optionNames(within(phoneRow).getByLabelText('Format'))).toEqual([
      'None',
      'Digits only',
      'Bank number',
      'Branch number',
      'eMPF ID',
      'eMPF employer ID',
      'eMPF member ID',
      'Account number',
      'Hong Kong phone number',
      'Mainland China phone number',
      'Phone number',
      'ISCEE number',
    ]);

    await user.selectOptions(within(nameRow).getByLabelText('Format'), 'HKID number');
    expect(within(nameRow).getByLabelText('Format')).toHaveAccessibleDescription(
      /Must be a valid HKID number, such as A123456\(3\)/,
    );
    await user.selectOptions(within(phoneRow).getByLabelText('Format'), 'Hong Kong phone number');
    await user.type(screen.getByLabelText('Template name'), 'MPF Enrolment');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    const createCall = calls.find((call) => call.path === '/api/templates');
    expect(parseJsonBody(createCall)).toMatchObject({
      formats: [],
      fields: [
        { key: 'full_name', format: { kind: 'common', name: 'hkid' } },
        { key: 'phone', format: { kind: 'common', name: 'hkPhoneNumber' } },
      ],
    });
  });

  it('saves the digits only and bank number common formats, each with its own hint', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const nameFormat = within(getFieldRow('姓名 Full Name')).getByLabelText('Format');
    const phoneFormat = within(getFieldRow('电话 Phone')).getByLabelText('Format');

    await user.selectOptions(nameFormat, 'Digits only');
    await user.selectOptions(phoneFormat, 'Bank number');

    expect(nameFormat).toHaveAccessibleDescription('Digits only, any length. Spaces are removed.');
    expect(phoneFormat).toHaveAccessibleDescription('Exactly 3 digits. Spaces are removed.');
    await user.type(screen.getByLabelText('Template name'), 'Direct Debit');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    const createCall = calls.find((call) => call.path === '/api/templates');
    expect(parseJsonBody(createCall)).toMatchObject({
      fields: [
        { key: 'full_name', format: { kind: 'common', name: 'digitsOnly' } },
        { key: 'phone', format: { kind: 'common', name: 'bankNo' } },
      ],
    });
  });

  it('keeps a format that suits a new field type, and clears it when None is chosen', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const phoneRow = getFieldRow('电话 Phone');

    await user.selectOptions(within(phoneRow).getByLabelText('Format'), 'Hong Kong phone number');
    await user.selectOptions(within(phoneRow).getByLabelText('Type'), 'Text');

    expect(within(phoneRow).getByLabelText('Format')).toHaveDisplayValue('Hong Kong phone number');

    await user.selectOptions(within(phoneRow).getByLabelText('Format'), 'None');

    expect(within(phoneRow).getByLabelText('Format')).toHaveValue('none');
    expect(within(phoneRow).getByLabelText('Format')).toHaveAccessibleDescription(
      "The value isn't checked.",
    );
  });

  it('drops a format that does not suit a new field type, and offers none for choice fields', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const nameRow = getFieldRow('姓名 Full Name');

    await user.selectOptions(within(nameRow).getByLabelText('Format'), 'HKID number');
    await user.selectOptions(within(nameRow).getByLabelText('Type'), 'Number');

    expect(within(nameRow).getByLabelText('Format')).toHaveValue('none');

    await user.selectOptions(within(nameRow).getByLabelText('Type'), 'Choice');

    expect(within(nameRow).queryByLabelText('Format')).not.toBeInTheDocument();
  });

  describe('a format that follows a choice', () => {
    const renderChoiceDraft = async () => {
      const backend = mockFetch({
        'POST /api/templates/drafts': respondWith(draftWithChoice),
        'POST /api/templates': respondWith(template, 201),
      });
      const rendered = renderWithProviders(<TemplateEditorPage />);
      await uploadBlankForm(rendered.user);
      return { ...rendered, calls: backend.calls, nameRow: getFieldRow('姓名 Full Name') };
    };
    const FOLLOWS_ACCOUNT_TYPE = 'Follows “Bank Account Type 銀行帳戶類別”';

    it('sets a format for each option of the choice and saves them', async () => {
      const { user, calls, nameRow } = await renderChoiceDraft();

      await user.selectOptions(within(nameRow).getByLabelText('Format'), FOLLOWS_ACCOUNT_TYPE);

      expect(within(nameRow).getByLabelText('Format')).toHaveAccessibleDescription(
        /Set a format for each option below/,
      );
      await user.selectOptions(
        within(nameRow).getByLabelText('Format when “Personal 個人” is ticked'),
        'HKID number',
      );
      await user.selectOptions(
        within(nameRow).getByLabelText('Format when “Joint 聯名” is ticked'),
        'ID or passport number',
      );
      await user.type(screen.getByLabelText('Template name'), 'Direct debit');
      await user.click(screen.getByRole('button', { name: 'Save template' }));

      await screen.findByText(/Template saved at/);
      const createCall = calls.find((call) => call.path === '/api/templates');
      expect(parseJsonBody(createCall)).toMatchObject({
        fields: [
          {
            key: 'full_name',
            format: {
              kind: 'followsChoice',
              choiceFieldId: 'field-account-type',
              formatsByOption: {
                'option-personal': { kind: 'common', name: 'hkid' },
                'option-joint': { kind: 'common', name: 'idNumber' },
              },
            },
          },
          { key: 'bank_account_type' },
        ],
      });
    });

    it('forgets an option set back to None, and option formats a new field type does not suit', async () => {
      const { user, nameRow } = await renderChoiceDraft();
      await user.selectOptions(within(nameRow).getByLabelText('Format'), FOLLOWS_ACCOUNT_TYPE);
      const personalFormat = () =>
        within(nameRow).getByLabelText('Format when “Personal 個人” is ticked');
      const jointFormat = () => within(nameRow).getByLabelText('Format when “Joint 聯名” is ticked');
      await user.selectOptions(personalFormat(), 'HKID number');
      await user.selectOptions(jointFormat(), 'ID or passport number');

      await user.selectOptions(jointFormat(), 'None');
      await user.selectOptions(within(nameRow).getByLabelText('Type'), 'Number');

      expect(within(nameRow).getByLabelText('Format')).toHaveDisplayValue(FOLLOWS_ACCOUNT_TYPE);
      expect(personalFormat()).toHaveValue('none');
      expect(jointFormat()).toHaveValue('none');
    });

    it('drops the format when the choice field it follows is no longer a choice', async () => {
      const { user, nameRow } = await renderChoiceDraft();
      await user.selectOptions(within(nameRow).getByLabelText('Format'), FOLLOWS_ACCOUNT_TYPE);

      await user.selectOptions(
        within(getFieldRow('Bank Account Type 銀行帳戶類別')).getByLabelText('Type'),
        'Text',
      );

      expect(within(nameRow).getByLabelText('Format')).toHaveValue('none');
      expect(within(nameRow).queryByLabelText(/Format when/)).not.toBeInTheDocument();
    });

    it('drops the format when the choice field it follows is removed', async () => {
      const { user, nameRow } = await renderChoiceDraft();
      await user.selectOptions(within(nameRow).getByLabelText('Format'), FOLLOWS_ACCOUNT_TYPE);

      await user.click(screen.getByRole('button', { name: 'Remove Bank Account Type 銀行帳戶類別' }));

      expect(within(nameRow).getByLabelText('Format')).toHaveValue('none');
    });
  });

  it('adds a field and focuses its key, then removes it and returns focus to the list', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);

    await user.click(screen.getByRole('button', { name: 'Add field' }));

    const newRow = getFieldRow('field3');
    expect(within(newRow).getByLabelText('JSON key')).toHaveFocus();
    expect(screen.getByRole('heading', { name: '3 fields' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Field box: field3 (field3), Text' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.clear(within(newRow).getByLabelText('JSON key'));
    await user.click(screen.getByRole('button', { name: 'Save template' }));
    expect(
      screen.getByRole('link', { name: 'Unnamed field: enter a JSON key.' }),
    ).toBeInTheDocument();
    await user.type(within(newRow).getByLabelText('JSON key'), 'field3');

    await user.click(within(newRow).getByRole('button', { name: 'Remove field3' }));
    await user.click(within(getFieldRow('电话 Phone')).getByRole('button', { name: 'Remove 电话 Phone' }));
    await user.click(within(getFieldRow('姓名 Full Name')).getByRole('button', { name: 'Remove 姓名 Full Name' }));

    expect(screen.getByRole('heading', { name: '0 fields' })).toHaveFocus();
    expect(screen.getByText(/No fields yet/)).toBeInTheDocument();
  });
});

describe('TemplateEditorPage — form formats', () => {
  const formatsSection = () => screen.getByRole('region', { name: "This form's formats" });

  const addFormat = async (
    user: ReturnType<typeof renderWithProviders>['user'],
    { name, rule }: { name: string; rule: string },
  ) => {
    await user.click(screen.getByRole('button', { name: 'Add format' }));
    await user.type(within(formatsSection()).getByLabelText('Name'), name);
    await user.selectOptions(within(getFieldRow(name)).getByLabelText('Rule'), rule);
    return getFieldRow(name);
  };

  it('starts with no formats of its own and the common ones to pick', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);

    expect(within(formatsSection()).getByText(/No formats for this form yet/)).toBeInTheDocument();
  });

  it('adds a named rule, offers it to the fields it suits and saves both', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);

    await user.click(screen.getByRole('button', { name: 'Add format' }));
    expect(within(formatsSection()).getByLabelText('Name')).toHaveFocus();
    await user.type(within(formatsSection()).getByLabelText('Name'), 'Member account number');
    const formatRow = getFieldRow('Member account number');
    await user.selectOptions(within(formatRow).getByLabelText('Rule'), 'Digits');
    await user.type(within(formatRow).getByLabelText('Minimum digits'), '8');
    await user.type(within(formatRow).getByLabelText('Maximum digits'), '8');
    const phoneFormat = within(getFieldRow('电话 Phone')).getByLabelText('Format');
    await user.selectOptions(phoneFormat, 'Member account number');

    expect(phoneFormat).toHaveAccessibleDescription(
      'Must be digits only, within the lengths set in “Member account number”. Spaces are removed.',
    );
    await user.type(screen.getByLabelText('Template name'), 'MPF Enrolment');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    const body = parseJsonBody(calls.find((call) => call.path === '/api/templates'));
    expect(body).toMatchObject({
      formats: [{ name: 'Member account number', kind: 'digits', minLength: 8, maxLength: 8 }],
      fields: [{ key: 'full_name' }, { key: 'phone', format: { kind: 'form' } }],
    });
    const { formats, fields } = templateInputSchema.parse(body);
    expect(fields[1]?.format).toEqual({ kind: 'form', formFormatId: formats[0]?.id });
  });

  it('describes a pattern rule to the field that uses it', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const formatRow = await addFormat(user, { name: 'Agent code', rule: 'Pattern' });

    await user.type(within(formatRow).getByLabelText('Pattern'), 'AA9999');
    const nameFormat = within(getFieldRow('姓名 Full Name')).getByLabelText('Format');
    await user.selectOptions(nameFormat, 'Agent code');

    expect(nameFormat).toHaveAccessibleDescription(
      'Must match the pattern AA9999, where 9 is a digit and A is a letter. Spaces are removed.',
    );
  });

  it('offers a date window to date fields only, and saves its settings', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const formatRow = await addFormat(user, { name: 'Signed recently', rule: 'Date window' });
    await user.type(within(formatRow).getByLabelText('Oldest date allowed (months ago)'), '6');
    await user.click(within(formatRow).getByLabelText('Allow dates in the future'));
    const nameRow = getFieldRow('姓名 Full Name');

    expect(within(nameRow).queryByRole('option', { name: 'Signed recently' })).not.toBeInTheDocument();
    await user.selectOptions(within(nameRow).getByLabelText('Type'), 'Date');
    await user.selectOptions(within(nameRow).getByLabelText('Format'), 'Signed recently');

    expect(within(nameRow).getByLabelText('Format')).toHaveAccessibleDescription(
      'Must be a real DD/MM/YYYY date within the dates allowed in “Signed recently”.',
    );
    await user.type(screen.getByLabelText('Template name'), 'MPF Enrolment');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    expect(parseJsonBody(calls.find((call) => call.path === '/api/templates'))).toMatchObject({
      formats: [{ kind: 'dateWindow', maxAgeMonths: 6, allowsFutureDates: true }],
      fields: [{ key: 'full_name', fieldType: 'date', format: { kind: 'form' } }, { key: 'phone' }],
    });
  });

  it('clears a field’s format when the rule it used is removed, and returns focus', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    await addFormat(user, { name: 'Account', rule: 'Digits' });
    const phoneFormat = within(getFieldRow('电话 Phone')).getByLabelText('Format');
    await user.selectOptions(phoneFormat, 'Account');

    await user.click(screen.getByRole('button', { name: 'Remove format Account' }));

    expect(phoneFormat).toHaveValue('none');
    expect(screen.getByRole('heading', { name: "This form's formats" })).toHaveFocus();
  });

  it('clears a field’s format when its rule changes to a kind the field does not suit', async () => {
    mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    const formatRow = await addFormat(user, { name: 'Account', rule: 'Digits' });
    const phoneFormat = within(getFieldRow('电话 Phone')).getByLabelText('Format');
    await user.selectOptions(phoneFormat, 'Account');

    await user.selectOptions(within(formatRow).getByLabelText('Rule'), 'Date window');

    expect(phoneFormat).toHaveValue('none');
  });

  it('blocks saving until each rule has a name and a valid pattern or lengths', async () => {
    const { calls } = mockNewTemplateBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadBlankForm(user);
    await user.click(screen.getByRole('button', { name: 'Add format' }));
    await user.type(screen.getByLabelText('Template name'), 'MPF Enrolment');

    await user.click(screen.getByRole('button', { name: 'Save template' }));

    const nameInput = within(formatsSection()).getByLabelText('Name');
    expect(nameInput).toBeInvalid();
    expect(nameInput).toHaveAccessibleDescription(/Enter a name for this format\./);
    expect(within(formatsSection()).getByLabelText('Pattern')).toHaveAccessibleDescription(
      /Enter a pattern\./,
    );
    await user.click(screen.getByRole('link', { name: 'Unnamed format: enter a name.' }));
    expect(nameInput).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Unnamed format: enter a pattern.' })).toBeInTheDocument();

    await user.type(nameInput, 'Code');
    await user.type(within(formatsSection()).getByLabelText('Pattern'), 'AA 99');
    await user.click(screen.getByRole('button', { name: 'Save template' }));
    expect(
      screen.getByRole('link', { name: 'Code: leave spaces out of the pattern.' }),
    ).toBeInTheDocument();

    await user.selectOptions(within(formatsSection()).getByLabelText('Rule'), 'Digits');
    await user.type(within(formatsSection()).getByLabelText('Minimum digits'), '9');
    await user.type(within(formatsSection()).getByLabelText('Maximum digits'), '8');
    await user.click(screen.getByRole('button', { name: 'Save template' }));
    expect(
      screen.getByRole('link', { name: 'Code: the minimum number of digits is more than the maximum.' }),
    ).toBeInTheDocument();
    expect(within(formatsSection()).getByLabelText('Minimum digits')).toBeInvalid();
    expect(calls.some((call) => call.path === '/api/templates')).toBe(false);

    await user.clear(within(formatsSection()).getByLabelText('Maximum digits'));
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
  });
});

describe('TemplateEditorPage — multi-page form', () => {
  const mockTwoPageBackend = () =>
    mockFetch({
      'POST /api/templates/drafts': respondWith(twoPageDraft),
      'POST /api/templates': respondWith(template, 201),
    });

  const uploadTwoPageForm = async (user: ReturnType<typeof renderWithProviders>['user']) => {
    await user.upload(screen.getByLabelText('Blank form'), BLANK_FORM);
    await screen.findByText(/Detected 3 fields/);
  };

  it('shows one page at a time with only that page\'s fields in the list', async () => {
    mockTwoPageBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadTwoPageForm(user);
    const pageSwitcher = screen.getByRole('group', { name: 'Form pages' });

    expect(within(pageSwitcher).getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('img', { name: 'Blank form page 1 of 2 with the detected field areas outlined' }),
    ).toHaveAttribute('src', `/api/templates/drafts/${DRAFT_ID}/pages/0/image`);
    expect(screen.queryByRole('button', { name: 'Field box: Signature (signature), Text' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '2 fields' })).toBeInTheDocument();
    expect(getFieldRow('姓名 Full Name')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Signature' })).not.toBeInTheDocument();

    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 2' }));

    expect(within(pageSwitcher).getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('img', { name: /page 2 of 2/ })).toHaveAttribute(
      'src',
      `/api/templates/drafts/${DRAFT_ID}/pages/1/image`,
    );
    expect(screen.getByRole('button', { name: 'Field box: Signature (signature), Text' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Field box: 姓名 Full Name (full_name), Text' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '1 field' })).toBeInTheDocument();
    expect(getFieldRow('Signature')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: '姓名 Full Name' })).not.toBeInTheDocument();
  });

  it('jumps to a field on another page from the error summary', async () => {
    mockTwoPageBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadTwoPageForm(user);
    const pageSwitcher = screen.getByRole('group', { name: 'Form pages' });

    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 2' }));
    await user.clear(within(getFieldRow('Signature')).getByLabelText('JSON key'));
    await user.click(within(pageSwitcher).getByRole('button', { name: 'Page 1' }));
    await user.click(screen.getByRole('button', { name: 'Save template' }));
    await user.click(screen.getByRole('link', { name: 'Signature: enter a JSON key.' }));

    expect(screen.getByRole('img', { name: /page 2 of 2/ })).toBeInTheDocument();
    expect(within(getFieldRow('Signature')).getByLabelText('JSON key')).toHaveFocus();
  });

  it('adds a new field to the page being shown and saves its page', async () => {
    const { calls } = mockTwoPageBackend();
    const { user } = renderWithProviders(<TemplateEditorPage />);
    await uploadTwoPageForm(user);

    await user.click(screen.getByRole('button', { name: 'Page 2' }));
    await user.click(screen.getByRole('button', { name: 'Add field' }));
    await user.type(screen.getByLabelText('Template name'), 'DDA');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    const createCall = calls.find((call) => call.path === '/api/templates');
    expect(parseJsonBody(createCall)).toMatchObject({
      fields: [{ pageIndex: 0 }, { pageIndex: 0 }, { pageIndex: 1 }, { key: 'field4', pageIndex: 1 }],
    });
  });
});

describe('TemplateEditorPage — existing template', () => {
  it('loads the saved template and updates it', async () => {
    const { calls } = mockFetch({
      [`GET ${TEMPLATE_PATH}`]: respondWith(template),
      [`PUT ${TEMPLATE_PATH}`]: respondWith({ ...template, name: 'Renamed' }),
    });
    const { user } = renderWithProviders(<TemplateEditorPage templateId={TEMPLATE_ID} />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading template…');
    const nameInput = await screen.findByLabelText('Template name');
    expect(nameInput).toHaveValue('MPF Enrolment');
    expect(screen.getByRole('img')).toHaveAttribute('src', `${TEMPLATE_PATH}/pages/0/image`);

    await user.clear(nameInput);
    await user.type(nameInput, 'Renamed');
    await user.click(screen.getByRole('button', { name: 'Save template' }));

    await screen.findByText(/Template saved at/);
    expect(parseJsonBody(calls.find((call) => call.method === 'PUT'))).toMatchObject({ name: 'Renamed' });
  });

  it('loads the template’s own formats and the fields that use them', async () => {
    const savedTemplate = {
      ...template,
      formats: [memberAccountFormat],
      fields: [nameField, { ...phoneField, format: { kind: 'form', formFormatId: memberAccountFormat.id } }],
    };
    mockFetch({ [`GET ${TEMPLATE_PATH}`]: respondWith(savedTemplate) });

    renderWithProviders(<TemplateEditorPage templateId={TEMPLATE_ID} />);

    const formatRow = await screen.findByRole('group', { name: 'Member account number' });
    expect(within(formatRow).getByLabelText('Minimum digits')).toHaveValue(8);
    expect(within(getFieldRow('电话 Phone')).getByLabelText('Format')).toHaveDisplayValue(
      'Member account number',
    );
  });

  it('shows an error when the template does not exist', async () => {
    mockFetch({
      [`GET ${TEMPLATE_PATH}`]: respondWith({ code: 'template_not_found', message: 'x' }, 404),
    });

    renderWithProviders(<TemplateEditorPage templateId={TEMPLATE_ID} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/doesn't exist anymore/);
    expect(screen.getByRole('link', { name: 'Back to templates' })).toHaveAttribute('href', '#/templates');
  });
});
