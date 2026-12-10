import { ScanEye, ScanText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BoxCheckTable } from './BoxCheckTable';
import { ExtractedFieldRow } from './ExtractedFieldRow';
import { isReadFieldView, type ResultFieldView } from './extractionView';
import { PendingFieldRow } from './PendingFieldRow';
import { WritingLinesTable } from './WritingLinesTable';

const HEADING_ID = 'result-fields-heading';

type FieldsView = 'values' | 'boxCheck' | 'writingLines';
type CheckView = Exclude<FieldsView, 'values'>;

const CHECK_VIEW_TOGGLES = [
  { view: 'boxCheck', labelKey: 'boxCheck.toggle', Icon: ScanEye },
  { view: 'writingLines', labelKey: 'writingLines.toggle', Icon: ScanText },
] as const;

const HEADING_KEYS = {
  values: 'result.fieldsHeading',
  boxCheck: 'boxCheck.heading',
  writingLines: 'writingLines.heading',
} as const satisfies Record<FieldsView, string>;

type ExtractedValuesPanelProps = {
  /** The fields on the page shown in the preview. */
  fieldViews: ResultFieldView[];
  /** Null for a one-page form, which needs no page heading. */
  pageNumber: number | null;
  /** Which checks any field on any page has, so their buttons stay put between pages. */
  availableChecks: Readonly<Record<CheckView, boolean>>;
  formatConfidence: (confidence: number) => string;
  formatDuration: (durationMs: number) => string;
  onValueChange: (fieldId: string, value: string) => void;
};

/** The values read on one page, or what a check saw in the same fields: the box classifier or the line finder. */
export const ExtractedValuesPanel = ({
  fieldViews,
  pageNumber,
  availableChecks,
  formatConfidence,
  formatDuration,
  onValueChange,
}: ExtractedValuesPanelProps) => {
  const { t } = useTranslation('extraction');
  const [chosenView, setChosenView] = useState<FieldsView>('values');
  const view = chosenView !== 'values' && !availableChecks[chosenView] ? 'values' : chosenView;
  const toggles = CHECK_VIEW_TOGGLES.filter((toggle) => availableChecks[toggle.view]);

  const toggleView = (toggledView: CheckView) =>
    setChosenView(view === toggledView ? 'values' : toggledView);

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

  const renderFields = () => {
    if (view === 'boxCheck') {
      return (
        <BoxCheckTable
          fieldViews={fieldViews}
          labelledBy={HEADING_ID}
          formatConfidence={formatConfidence}
        />
      );
    }
    if (view === 'writingLines') {
      return <WritingLinesTable fieldViews={fieldViews} labelledBy={HEADING_ID} />;
    }
    return <ul className="extracted-list">{fieldViews.map(renderRow)}</ul>;
  };

  return (
    <section className="panel result__fields" aria-labelledby={HEADING_ID}>
      <div className="panel__header">
        <h2 id={HEADING_ID} className="panel__title">
          {t(HEADING_KEYS[view])}
        </h2>
        {toggles.length > 0 && (
          <div className="panel__actions">
            {toggles.map(({ view: checkView, labelKey, Icon }) => (
              <button
                key={checkView}
                type="button"
                className="button button--secondary button--small"
                aria-pressed={view === checkView}
                onClick={() => toggleView(checkView)}
              >
                <Icon aria-hidden="true" className="icon icon--sm" />
                {t(labelKey)}
              </button>
            ))}
          </div>
        )}
      </div>
      {pageNumber !== null && (
        <h3 className="field-group__heading">{t('common:pages.page', { number: pageNumber })}</h3>
      )}
      {renderFields()}
    </section>
  );
};
