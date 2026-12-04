import { useTranslation } from 'react-i18next';
import { formatDurationInSeconds } from '../../utils/formatDuration';
import { countByStatus, isReadFieldView, type ResultFieldView } from './extractionView';

type ExtractionSummaryProps = {
  fieldViews: ResultFieldView[];
  /** Null while fields are still being read. */
  durationMs: number | null;
};

/** Only the final summary is announced, so screen readers are not interrupted by every field. */
export const ExtractionSummary = ({ fieldViews, durationMs }: ExtractionSummaryProps) => {
  const { t, i18n } = useTranslation('extraction');
  const readFields = fieldViews.filter(isReadFieldView);
  const statusCounts = countByStatus(readFields);
  const isFinished = durationMs !== null;

  return (
    <p className="result__summary">
      {!isFinished && t('result.progress', { read: readFields.length, total: fieldViews.length })}
      <span role="status">
        {isFinished && (
          <>
            {t('result.summary', {
              total: fieldViews.length,
              confirmed: statusCounts.confirmed,
              review: statusCounts.review,
              empty: statusCounts.empty,
            })}{' '}
            {t('result.duration', { duration: formatDurationInSeconds(durationMs, i18n.language) })}
          </>
        )}
      </span>
    </p>
  );
};
