import { useTranslation } from 'react-i18next';
import type { WritingLines } from '../../api/schemas';

// Line numbers sit this far in from the crop's left edge and below each line's top, in crop pixels.
const LINE_NUMBER_INSET_PX = 4;
const LINE_NUMBER_FONT_SIZE_PX = 14;

type WritingLinesPreviewProps = {
  cropImageDataUrl: string;
  /** The field's label, naming the crop for screen readers. */
  fieldName: string;
  writingLines: WritingLines;
};

const isAlternateLine = (lineIndex: number): boolean => lineIndex % 2 === 1;

/** A field's crop with the lines it was read as shaded and the text the detection model found outlined. */
export const WritingLinesPreview = ({
  cropImageDataUrl,
  fieldName,
  writingLines,
}: WritingLinesPreviewProps) => {
  const { t } = useTranslation('extraction');
  const { source, cropWidth, cropHeight, textRegions, lines } = writingLines;
  const hasCounts = source !== 'none';

  return (
    <figure className="writing-lines">
      <div className="writing-lines__crop">
        <img
          className="writing-lines__image"
          src={cropImageDataUrl}
          alt={t('result.cropAlt', { label: fieldName })}
        />
        <svg
          className="writing-lines__overlay"
          viewBox={`0 0 ${cropWidth} ${cropHeight}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {lines.map((line, lineIndex) => (
            <g key={`${line.top}-${line.bottom}`}>
              <rect
                className={
                  isAlternateLine(lineIndex)
                    ? 'writing-lines__line writing-lines__line--alternate'
                    : 'writing-lines__line'
                }
                x={0}
                y={line.top}
                width={cropWidth}
                height={line.bottom - line.top}
              />
              <text
                className="writing-lines__line-number"
                x={LINE_NUMBER_INSET_PX}
                y={line.top + LINE_NUMBER_INSET_PX + LINE_NUMBER_FONT_SIZE_PX}
                fontSize={LINE_NUMBER_FONT_SIZE_PX}
              >
                {lineIndex + 1}
              </text>
            </g>
          ))}
          {textRegions.map((region) => (
            <rect
              key={`${region.top}-${region.left}-${region.bottom}-${region.right}`}
              className="writing-lines__text-region"
              x={region.left}
              y={region.top}
              width={region.right - region.left}
              height={region.bottom - region.top}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
      </div>
      <figcaption className="writing-lines__caption">
        <span>{t(`writingLines.sources.${source}`)}</span>
        {hasCounts && (
          <span>
            {t('writingLines.counts', {
              lines: t('writingLines.lineCount', { count: lines.length }),
              textAreas: t('writingLines.textAreaCount', { count: textRegions.length }),
            })}
          </span>
        )}
      </figcaption>
    </figure>
  );
};
