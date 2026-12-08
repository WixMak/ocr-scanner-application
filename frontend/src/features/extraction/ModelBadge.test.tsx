import { screen } from '@testing-library/react';
import type { EngineReading } from '../../api/schemas';
import { renderWithProviders } from '../../test/renderWithProviders';
import { ModelBadge } from './ModelBadge';

const COMB_READING: EngineReading = {
  engine: 'omlx-comb',
  model: 'paddleocr-vl-empf-2026-12-07.1',
  text: '024',
  confidence: 0.99,
};
const PADDLE_READING: EngineReading = {
  engine: 'paddle',
  model: 'v6-medium-batch100-lr1e-5-best',
  text: 'CHAN',
  confidence: 0.9,
};

const renderBadge = (reading: EngineReading) =>
  renderWithProviders(<ModelBadge reading={reading} />);

describe('ModelBadge', () => {
  it('names the comb cell model by its short name', () => {
    renderBadge(COMB_READING);

    const badge = screen.getByText('comb-cell-model');
    expect(badge).toHaveTextContent('Read by comb-cell-model');
    expect(badge).toHaveClass('model-badge--comb');
  });

  it('names the trained Paddle model by its short name', () => {
    renderBadge(PADDLE_READING);

    expect(screen.getByText('trained-paddleV6-model')).toHaveClass('model-badge--other');
  });

  it('marks a value read after the comb cell model did not answer', () => {
    renderBadge({ ...PADDLE_READING, fellBackFrom: 'omlx-comb' });

    expect(screen.getByText('trained-paddleV6-model')).toHaveClass('model-badge--fell-back');
  });

  it('shows the engine name of a model without a short name', () => {
    renderBadge({ ...PADDLE_READING, engine: 'tesseract' });

    expect(screen.getByText('tesseract')).toBeInTheDocument();
  });
});
