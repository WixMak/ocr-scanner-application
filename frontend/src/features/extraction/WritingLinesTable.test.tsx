import { screen, within } from '@testing-library/react';
import type { ExtractedField } from '../../api/schemas';
import { extractionResult, toFinishedProgress } from '../../test/fixtures';
import { renderWithProviders } from '../../test/renderWithProviders';
import { toFieldViews } from './extractionView';
import { WritingLinesTable } from './WritingLinesTable';

const [nameField, phoneField, dateField] = extractionResult.fields;
if (!nameField || !phoneField || !dateField) {
  throw new Error('Fixture fields not found');
}

const signatureField: ExtractedField = {
  ...dateField,
  fieldId: 'field-signature',
  key: 'applicantSignature',
  fieldType: 'signature',
  status: 'confirmed',
};

const renderTable = (fields: ExtractedField[], readFieldIds: string[]) => {
  const progress = toFinishedProgress({ ...extractionResult, fields });
  const readFields = Object.fromEntries(
    Object.entries(progress.readFields).filter(([fieldId]) => readFieldIds.includes(fieldId)),
  );
  renderWithProviders(
    <>
      <h2 id="writing-lines-heading">Line detection</h2>
      <WritingLinesTable
        fieldViews={toFieldViews({ ...progress, readFields }, {})}
        labelledBy="writing-lines-heading"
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

describe('WritingLinesTable', () => {
  it('is named by the heading it is given and explains what the drawing shows', () => {
    renderTable([nameField], [nameField.fieldId]);

    expect(screen.getByRole('table', { name: 'Line detection' })).toBeInTheDocument();
    expect(screen.getByText(/Shaded, numbered bands are the lines read one at a time/)).toBeInTheDocument();
  });

  it('shows each read field beside the lines it was read as', () => {
    renderTable([nameField, phoneField], [nameField.fieldId, phoneField.fieldId]);

    const nameRow = rowFor('姓名 Full Name');
    expect(within(nameRow).getByRole('img', { name: 'Area read for 姓名 Full Name' })).toBeInTheDocument();
    expect(cellsOf(nameRow)).toEqual([
      '陈大文',
      expect.stringContaining('Lines from the detection model.'),
    ]);
    expect(within(rowFor('电话 Phone')).getByText('1 line, 0 text areas.')).toBeInTheDocument();
  });

  it('names the crop of a field with no label by its key', () => {
    const unlabelledField: ExtractedField = { ...dateField, writingLines: nameField.writingLines };
    renderTable([unlabelledField], [unlabelledField.fieldId]);

    expect(screen.getByRole('img', { name: 'Area read for signed_date' })).toBeInTheDocument();
  });

  it('shows a field still being read as reading in both columns', () => {
    renderTable([nameField, phoneField], [nameField.fieldId]);

    expect(cellsOf(rowFor('电话 Phone'))).toEqual(['Reading…', 'Reading…']);
  });

  it('shows a dash for a field that was not split into lines, such as a signature', () => {
    renderTable([dateField, signatureField], [dateField.fieldId, signatureField.fieldId]);

    expect(cellsOf(rowFor('signed_date'))).toEqual(['(blank)', '—']);
    expect(cellsOf(rowFor('applicantSignature'))).toEqual(['Signed', '—']);
  });
});
