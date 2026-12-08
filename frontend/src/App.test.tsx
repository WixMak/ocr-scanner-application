import { screen, within } from '@testing-library/react';
import { App } from './App';
import { TEMPLATE_ID, healthyStatus, templateSummary } from './test/fixtures';
import { mockFetch, respondWith } from './test/mockFetch';
import { renderWithProviders } from './test/renderWithProviders';

const mockBackend = (health: unknown = healthyStatus) =>
  mockFetch({
    'GET /api/health': respondWith(health),
    'GET /api/templates': respondWith([templateSummary]),
  });

describe('App', () => {
  it('shows the template list by default and marks it as the current page', async () => {
    mockBackend();

    renderWithProviders(<App />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Templates' })).toHaveFocus();
    const navigation = screen.getByRole('navigation', { name: 'Main' });
    expect(within(navigation).getByRole('link', { name: 'Templates' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute('href', '#main-content');
  });

  it('follows hash navigation to the extraction page', async () => {
    mockBackend();
    const { user } = renderWithProviders(<App />);

    await user.click(screen.getByRole('link', { name: 'Extract values' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Extract values' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Extract values' })).toHaveAttribute('aria-current', 'page');
  });

  it.each([
    ['#/templates/new', 'New template'],
    [`#/templates/${TEMPLATE_ID}`, 'Edit template'],
  ])('opens the template editor for %s', async (hash, heading) => {
    mockBackend();
    window.location.hash = hash;

    renderWithProviders(<App />);

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
  });

  it('names the reading model when it cannot be loaded', async () => {
    mockBackend({ readingModel: { model: 'tuned_rec.onnx', isAvailable: false } });

    renderWithProviders(<App />);

    expect(
      await screen.findByText(/The reading model tuned_rec.onnx can't be loaded/),
    ).toBeInTheDocument();
  });
});
