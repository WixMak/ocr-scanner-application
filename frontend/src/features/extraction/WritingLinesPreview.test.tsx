import { screen } from '@testing-library/react';
import type { WritingLines } from '../../api/schemas';
import { NAME_CROP_IMAGE_DATA_URL } from '../../test/fixtures';
import { renderWithProviders } from '../../test/renderWithProviders';
import { WritingLinesPreview } from './WritingLinesPreview';

const DETECTED_TWO_LINES: WritingLines = {
  source: 'detection',
  cropWidth: 600,
  cropHeight: 120,
  textRegions: [
    { top: 12, bottom: 52, left: 20, right: 240 },
    { top: 14, bottom: 50, left: 260, right: 420 },
    { top: 66, bottom: 108, left: 20, right: 300 },
  ],
  lines: [
    { top: 12, bottom: 59 },
    { top: 59, bottom: 108 },
  ],
};

const renderPreview = (writingLines: WritingLines) =>
  renderWithProviders(
    <WritingLinesPreview
      cropImageDataUrl={NAME_CROP_IMAGE_DATA_URL}
      fieldName="Full Name"
      writingLines={writingLines}
    />,
  );

/** The drawn overlay is hidden from assistive technology, so its shapes are found by class. */
const overlayShapes = (container: HTMLElement, className: string) =>
  Array.from(container.querySelectorAll(`.${className}`), (shape) => ({
    y: Number(shape.getAttribute('y')),
    height: Number(shape.getAttribute('height')),
  }));

describe('WritingLinesPreview', () => {
  it('shows the crop with each line shaded and each text area outlined', () => {
    const { container } = renderPreview(DETECTED_TWO_LINES);

    expect(screen.getByRole('img', { name: 'Area read for Full Name' })).toHaveAttribute(
      'src',
      NAME_CROP_IMAGE_DATA_URL,
    );
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 600 120');
    expect(overlayShapes(container, 'writing-lines__line')).toEqual([
      { y: 12, height: 47 },
      { y: 59, height: 49 },
    ]);
    expect(overlayShapes(container, 'writing-lines__text-region')).toHaveLength(3);
  });

  it('says the detection model found the lines, and how many', () => {
    renderPreview(DETECTED_TWO_LINES);

    expect(screen.getByText('Lines from the detection model.')).toBeInTheDocument();
    expect(screen.getByText('2 lines, 3 text areas.')).toBeInTheDocument();
  });

  it('says the ruled lines were used when the detection model found no text', () => {
    renderPreview({
      ...DETECTED_TWO_LINES,
      source: 'ruledLines',
      textRegions: [],
      lines: [{ top: 8, bottom: 52 }],
    });

    expect(
      screen.getByText(
        "The detection model found no text, so the blank form's ruled lines were used.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('1 line, 0 text areas.')).toBeInTheDocument();
  });

  it('says the field was read as one line when no lines were found, without counts', () => {
    renderPreview({ ...DETECTED_TWO_LINES, source: 'none', textRegions: [], lines: [] });

    expect(
      screen.getByText('No lines found, so the field was read as one line.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/text areas?\./)).not.toBeInTheDocument();
  });
});
