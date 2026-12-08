import { useTranslation } from 'react-i18next';
import { BoxCheckSummary } from './BoxCheckSummary';
import { isReadFieldView, signatureStateKey, type ResultFieldView } from './extractionView';

type BoxCheckTableProps = {
  fieldViews: ResultFieldView[];
  /** The id of the heading that names the table. */
  labelledBy: string;
  formatConfidence: (confidence: number) => string;
};

/** Each field's value as read beside what the box classifier saw, to compare the two. */
export const BoxCheckTable = ({ fieldViews, labelledBy, formatConfidence }: BoxCheckTableProps) => {
  const { t } = useTranslation('extraction');

  const renderValueRead = (field: ResultFieldView) => {
    if (!isReadFieldView(field)) {
      return t('common:fieldStatus.reading');
    }
    if (field.fieldType === 'signature') {
      return t(signatureStateKey(field));
    }
    return field.value || t('result.noValue');
  };

  const renderBoxCheck = (field: ResultFieldView) => {
    if (!isReadFieldView(field)) {
      return t('common:fieldStatus.reading');
    }
    if (field.boxCheck === undefined) {
      return t('result.notApplicable');
    }
    return <BoxCheckSummary boxCheck={field.boxCheck} formatConfidence={formatConfidence} />;
  };

  return (
    <div className="table-scroller">
      <table className="data-table box-check__table" aria-labelledby={labelledBy}>
          <thead>
            <tr>
              <th scope="col">{t('boxCheck.columns.field')}</th>
              <th scope="col">{t('boxCheck.columns.valueRead')}</th>
              <th scope="col">{t('boxCheck.columns.boxCheck')}</th>
            </tr>
          </thead>
          <tbody>
            {fieldViews.map((field) => (
              <tr key={field.fieldId}>
                <th scope="row">{field.label || field.key}</th>
                <td>{renderValueRead(field)}</td>
                <td>{renderBoxCheck(field)}</td>
              </tr>
            ))}
          </tbody>
      </table>
    </div>
  );
};
