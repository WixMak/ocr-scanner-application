import { screen, within } from '@testing-library/react';
import { accountTypeField, memberAccountFormat, nameField } from '../../test/fixtures';
import { renderWithProviders } from '../../test/renderWithProviders';
import { FieldFormatEditor } from './FieldFormatEditor';

describe('FieldFormatEditor', () => {
  it('shows no option formats for a format following a choice field that is not in the template', () => {
    const field = {
      ...nameField,
      format: { kind: 'followsChoice', choiceFieldId: 'removed-choice', formatsByOption: {} },
    } as const;

    renderWithProviders(
      <FieldFormatEditor
        field={field}
        choiceFields={[]}
        formFormats={[]}
        onFocus={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByLabelText('Format')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Format when/)).not.toBeInTheDocument();
  });

  it('names a choice field without a label by its key', () => {
    renderWithProviders(
      <FieldFormatEditor
        field={nameField}
        choiceFields={[{ ...accountTypeField, label: '' }]}
        formFormats={[]}
        onFocus={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByRole('option', { name: 'Follows “bank_account_type”' })).toBeInTheDocument();
  });

  it('numbers choice fields that share a label so each can be told apart', () => {
    renderWithProviders(
      <FieldFormatEditor
        field={nameField}
        choiceFields={[
          accountTypeField,
          { ...accountTypeField, id: 'second-account-type', key: 'bank_account_type2' },
          { ...accountTypeField, id: 'document-type', key: 'document_type', label: 'Document Type' },
          { ...accountTypeField, id: 'third-account-type', key: 'bank_account_type3' },
        ]}
        formFormats={[]}
        onFocus={() => undefined}
        onChange={() => undefined}
      />,
    );

    const followsOptions = within(
      screen.getByRole('group', { name: 'Follows a choice' }),
    ).getAllByRole('option');
    expect(followsOptions.map((option) => option.textContent)).toEqual([
      `Follows “${accountTypeField.label}”`,
      `Follows “${accountTypeField.label} (2)”`,
      'Follows “Document Type”',
      `Follows “${accountTypeField.label} (3)”`,
    ]);
  });

  it('names a form format without a name as a new format', () => {
    renderWithProviders(
      <FieldFormatEditor
        field={nameField}
        choiceFields={[]}
        formFormats={[{ ...memberAccountFormat, name: '' }]}
        onFocus={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByRole('option', { name: 'New format' })).toBeInTheDocument();
  });

  it('says the value is not checked when its form format is not in the template', () => {
    const field = { ...nameField, format: { kind: 'form', formFormatId: 'removed' } } as const;

    renderWithProviders(
      <FieldFormatEditor
        field={field}
        choiceFields={[]}
        formFormats={[]}
        onFocus={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByLabelText('Format')).toHaveAccessibleDescription("The value isn't checked.");
  });
});
