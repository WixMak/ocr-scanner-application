import { screen } from '@testing-library/react';
import { accountTypeField, nameField } from '../../test/fixtures';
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
        shouldShowProblems={false}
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
        shouldShowProblems={false}
        onFocus={() => undefined}
        onChange={() => undefined}
      />,
    );

    expect(screen.getByRole('option', { name: 'Follows “bank_account_type”' })).toBeInTheDocument();
  });
});
