import { screen, within } from '@testing-library/react';
import type { ExtractedField } from '../../api/schemas';
import { extractionResult, toFinishedProgress } from '../../test/fixtures';
import { renderWithProviders } from '../../test/renderWithProviders';
import { BoxCheckTable } from './BoxCheckTable';
import { toFieldViews } from './extractionView';

const formatPercent = (confidence: number): string => `${Math.round(confidence * 100)}%`;

const [nameField, phoneField] = extractionResult.fields;
if (!nameField || !phoneField) {
  throw new Error('Fixture fields not found');
}

const signatureField: ExtractedField = {
  ...nameField,
  fieldId: 'field-signature',
  key: 'applicantSignature',
  label: '',
  fieldType: 'signature',
  value: '',
  status: 'confirmed',
  boxCheck: {
    kind: 'written',
    state: { label: 'normal', confidence: 0.9 },
    script: { label: 'english', confidence: 0.5 },
  },
};

const consentField: ExtractedField = {
  ...nameField,
  fieldId: 'field-consent',
  key: 'consent',
  label: 'Consent',
  fieldType: 'choice',
  value: 'Yes',
  boxCheck: {
    kind: 'choice',
    options: [{ optionId: 'yes', label: 'Yes', tick: { label: 'ticked', confidence: 0.98 } }],
  },
};

const renderPanel = (fields: ExtractedField[], readFieldIds: string[]) => {
  const progress = toFinishedProgress({ ...extractionResult, fields });
  const readFields = Object.fromEntries(
    Object.entries(progress.readFields).filter(([fieldId]) => readFieldIds.includes(fieldId)),
  );
  renderWithProviders(
    <>
      <h2 id="box-check-heading">Box check</h2>
      <BoxCheckTable
        fieldViews={toFieldViews({ ...progress, readFields }, {})}
        labelledBy="box-check-heading"
        formatConfidence={formatPercent}
      />
    </>,
  );
};

const rowFor = (fieldName: string): HTMLElement => {
  const row = screen.getByRole('rowheader', { name: fieldName }).closest('tr');
  if (!row) {
    throw new Error(`No row for ${fieldName}`);
  }
  return row;
};

const cellsOf = (row: HTMLElement): (string | null)[] =>
  within(row)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('BoxCheckTable', () => {
  it('is named by the heading it is given', () => {
    renderPanel([nameField], [nameField.fieldId]);

    expect(screen.getByRole('table', { name: 'Box check' })).toBeInTheDocument();
  });

  it('shows a field still being read as reading in both columns', () => {
    renderPanel([nameField, phoneField], [nameField.fieldId]);

    expect(cellsOf(rowFor('电话 Phone'))).toEqual(['Reading…', 'Reading…']);
    expect(cellsOf(rowFor('姓名 Full Name'))).toEqual(['陈大文', 'Written (99%) · Chinese (96%)']);
  });

  it('shows whether a signature field is signed, and each tick box of a choice', () => {
    renderPanel([signatureField, consentField], [signatureField.fieldId, consentField.fieldId]);

    expect(cellsOf(rowFor('applicantSignature'))).toEqual(['Signed', 'Written (90%) · English (50%)']);
    expect(within(rowFor('Consent')).getByRole('listitem')).toHaveTextContent('Yes: Ticked (98%)');
  });
});
