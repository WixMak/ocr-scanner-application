import { useTranslation } from 'react-i18next';
import { isReadFieldView, type ResultFieldView } from './extractionView';
import { FieldValueRead } from './FieldValueRead';
import { WritingLinesPreview } from './WritingLinesPreview';

type WritingLinesTableProps = {
  fieldViews: ResultFieldView[];
  /** The id of the heading that names the table. */
  labelledBy: string;
};

/** Each field's value as read beside the lines of writing it was read as, to check how lines were found. */
export const WritingLinesTable = ({ fieldViews, labelledBy }: WritingLinesTableProps) => {
  const { t } = useTranslation('extraction');

  const renderWritingLines = (field: ResultFieldView) => {
    if (!isReadFieldView(field)) {
      return t('common:fieldStatus.reading');
    }
    if (field.writingLines === undefined) {
      return t('result.notApplicable');
    }
    return (
      <WritingLinesPreview
        cropImageDataUrl={field.cropImageDataUrl}
        fieldName={field.label || field.key}
        writingLines={field.writingLines}
      />
    );
  };

  return (
    <>
      <p className="writing-lines__legend">{t('writingLines.legend')}</p>
      <div className="table-scroller">
        <table className="data-table writing-lines__table" aria-labelledby={labelledBy}>
          <thead>
            <tr>
              <th scope="col">{t('writingLines.columns.field')}</th>
              <th scope="col">{t('writingLines.columns.valueRead')}</th>
              <th scope="col">{t('writingLines.columns.linesFound')}</th>
            </tr>
          </thead>
          <tbody>
            {fieldViews.map((field) => (
              <tr key={field.fieldId}>
                <th scope="row">{field.label || field.key}</th>
                <td>
                  <FieldValueRead field={field} />
                </td>
                <td>{renderWritingLines(field)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};
