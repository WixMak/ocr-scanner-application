import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { extractionResult, toFinishedProgress } from '../../test/fixtures';
import { ExtractedValuesPanel } from './ExtractedValuesPanel';
import { toFieldViews } from './extractionView';

const fieldViews = toFieldViews(toFinishedProgress(extractionResult), {});

const panelWith = (availableChecks: { boxCheck: boolean; writingLines: boolean }) => (
  <ExtractedValuesPanel
    fieldViews={fieldViews}
    pageNumber={null}
    availableChecks={availableChecks}
    formatConfidence={(confidence) => `${Math.round(confidence * 100)}%`}
    formatDuration={(durationMs) => `${durationMs} ms`}
    onValueChange={() => undefined}
  />
);

describe('ExtractedValuesPanel', () => {
  it('goes back to the values when the check shown is no longer available', async () => {
    // Rendered without providers: the panel needs none, and rerender must keep the same tree to keep its state.
    const user = userEvent.setup();
    const { rerender } = render(panelWith({ boxCheck: true, writingLines: true }));

    await user.click(screen.getByRole('button', { name: 'Line detection' }));
    rerender(panelWith({ boxCheck: true, writingLines: false }));

    expect(screen.getByRole('heading', { level: 2, name: 'Extracted values' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Line detection' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Box check' })).toHaveAttribute('aria-pressed', 'false');
  });
});
