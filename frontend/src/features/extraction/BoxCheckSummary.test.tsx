import { screen } from '@testing-library/react';
import type { BoxCheck } from '../../api/schemas';
import { renderWithProviders } from '../../test/renderWithProviders';
import { BoxCheckSummary } from './BoxCheckSummary';

const formatPercent = (confidence: number): string => `${Math.round(confidence * 100)}%`;

const renderSummary = (boxCheck: BoxCheck) =>
  renderWithProviders(
    <BoxCheckSummary boxCheck={boxCheck} formatConfidence={formatPercent} />,
  );

describe('BoxCheckSummary', () => {
  it('says what is written in the box and in which script', () => {
    renderSummary({
      kind: 'written',
      state: { label: 'normal', confidence: 0.99 },
      script: { label: 'digits', confidence: 0.93 },
    });

    expect(screen.getByText('Written (99%) · Digits (93%)')).toBeInTheDocument();
  });

  it('leaves the script out when nothing plain is written', () => {
    renderSummary({
      kind: 'written',
      state: { label: 'slash', confidence: 0.85 },
      script: { label: 'english', confidence: 0.6 },
    });

    expect(screen.getByText('Slashed through (85%)')).toBeInTheDocument();
    expect(screen.queryByText(/English/)).not.toBeInTheDocument();
  });

  it('lists what it saw in each tick box of a choice', () => {
    renderSummary({
      kind: 'choice',
      options: [
        { optionId: 'yes', label: 'Yes', tick: { label: 'ticked', confidence: 0.98 } },
        { optionId: 'no', label: 'No', tick: { label: 'cancelled', confidence: 0.7 } },
      ],
    });

    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Yes: Ticked (98%)',
      'No: Ticked, then scribbled over (70%)',
    ]);
  });
});
