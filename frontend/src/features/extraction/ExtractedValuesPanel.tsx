import { ScanEye } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BoxCheckTable } from './BoxCheckTable';
import { ExtractedFieldRow } from './ExtractedFieldRow';
import { isReadFieldView, type ResultFieldView } from './extractionView';
import { PendingFieldRow } from './PendingFieldRow';

const HEADING_ID = 'result-fields-heading';

type ExtractedValuesPanelProps = {
  /** The fields on the page shown in the preview. */
  fieldViews: ResultFieldView[];
  /** Null for a one-page form, which needs no page heading. */
  pageNumber: number | null;
  /** Whether any field on any page has a box check, so the button stays put between pages. */
  hasBoxChecks: boolean;
  formatConfidence: (confidence: number) => string;
  formatDuration: (durationMs: number) => string;
  onValueChange: (fieldId: string, value: string) => void;
};

/** The values read on one page, or what the box classifier saw in the same fields. */
export const ExtractedValuesPanel = ({
  fieldViews,
  pageNumber,
  hasBoxChecks,
  formatConfidence,
  formatDuration,
  onValueChange,
}: ExtractedValuesPanelProps) => {
  const { t } = useTranslation('extraction');
  const [isBoxCheckShown, setIsBoxCheckShown] = useState(false);
  const isShowingBoxCheck = hasBoxChecks && isBoxCheckShown;

  const renderRow = (field: ResultFieldView) => {
    if (!isReadFieldView(field)) {
      return <PendingFieldRow key={field.fieldId} field={field} />;
    }
    return (
      <ExtractedFieldRow
        key={field.fieldId}
        field={field}
        formatConfidence={formatConfidence}
        formatDuration={formatDuration}
        onValueChange={onValueChange}
      />
    );
  };

  return (
    <section className="panel result__fields" aria-labelledby={HEADING_ID}>
      <div className="panel__header">
        <h2 id={HEADING_ID} className="panel__title">
          {isShowingBoxCheck ? t('boxCheck.heading') : t('result.fieldsHeading')}
        </h2>
        {hasBoxChecks && (
          <button
            type="button"
            className="button button--secondary button--small"
            aria-pressed={isShowingBoxCheck}
            onClick={() => setIsBoxCheckShown((isShown) => !isShown)}
          >
            <ScanEye aria-hidden="true" className="icon icon--sm" />
            {t('boxCheck.toggle')}
          </button>
        )}
      </div>
      {pageNumber !== null && (
        <h3 className="field-group__heading">{t('common:pages.page', { number: pageNumber })}</h3>
      )}
      {isShowingBoxCheck ? (
        <BoxCheckTable
          fieldViews={fieldViews}
          labelledBy={HEADING_ID}
          formatConfidence={formatConfidence}
        />
      ) : (
        <ul className="extracted-list">{fieldViews.map(renderRow)}</ul>
      )}
    </section>
  );
};
