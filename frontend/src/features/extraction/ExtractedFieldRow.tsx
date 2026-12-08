import { useTranslation } from 'react-i18next';
import { StatusBadge } from '../../components/StatusBadge';
import {
  extractedValueInputId,
  formatProblemToShow,
  modelLabelKey,
  signatureStateKey,
  type ExtractedFieldView,
} from './extractionView';
import { ModelBadge } from './ModelBadge';

type ExtractedFieldRowProps = {
  field: ExtractedFieldView;
  formatConfidence: (confidence: number) => string;
  formatDuration: (durationMs: number) => string;
  onValueChange: (fieldId: string, value: string) => void;
};

export const ExtractedFieldRow = ({
  field,
  formatConfidence,
  formatDuration,
  onValueChange,
}: ExtractedFieldRowProps) => {
  const { t } = useTranslation('extraction');
  const inputId = extractedValueInputId(field.fieldId);
  const detailsId = `${inputId}-details`;
  const confidenceText =
    field.status === 'empty' ? t('result.notApplicable') : formatConfidence(field.confidence);
  const isSignature = field.fieldType === 'signature';
  const shownValue = isSignature ? t(signatureStateKey(field)) : field.displayValue;
  const shownFormatProblem = formatProblemToShow(field);
  const fallenBackReadings = field.readings.flatMap(({ engine, fellBackFrom }) =>
    fellBackFrom === undefined ? [] : [{ engine, fellBackFrom }],
  );

  return (
    <li className={`extracted-row extracted-row--${field.displayStatus}`}>
      <div className="extracted-row__header">
        <label htmlFor={inputId} className="extracted-row__label">
          {field.label || field.key}
        </label>
        <span className="extracted-row__badges">
          {field.readings.map((reading) => (
            <ModelBadge key={reading.engine} reading={reading} />
          ))}
          <StatusBadge status={field.displayStatus} />
        </span>
      </div>
      <img
        className="extracted-row__crop"
        src={field.cropImageDataUrl}
        alt={t('result.cropAlt', { label: field.label || field.key })}
      />
      <input
        id={inputId}
        className="input"
        value={shownValue}
        readOnly={isSignature}
        aria-describedby={detailsId}
        onChange={(event) => onValueChange(field.fieldId, event.target.value)}
      />
      <p id={detailsId} className="extracted-row__meta">
        <code className="extracted-row__key">{field.key}</code>
        <span>{t('result.confidence', { confidence: confidenceText })}</span>
        {shownFormatProblem && (
          <span className="extracted-row__format-problem">
            {t(`result.formatProblems.${shownFormatProblem}`)}
          </span>
        )}
        {field.readings.length > 0 && (
          <span>{t('result.readTime', { duration: formatDuration(field.readDurationMs) })}</span>
        )}
        {fallenBackReadings.map(({ engine, fellBackFrom }) => (
          <span key={engine} className="extracted-row__format-problem">
            {t('result.fellBack', {
              skippedModel: t(modelLabelKey(fellBackFrom), { defaultValue: fellBackFrom }),
              model: t(modelLabelKey(engine), { defaultValue: engine }),
            })}
          </span>
        ))}
      </p>
    </li>
  );
};
