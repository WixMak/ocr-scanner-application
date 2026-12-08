import { useTranslation } from 'react-i18next';
import { toOverlayPosition, type ImageSize } from '../templates/boxGeometry';
import {
  extractedValueInputId,
  signatureStateKey,
  type ExtractedFieldView,
  type ResultFieldView,
} from './extractionView';

type ResultFieldBoxProps = {
  field: ResultFieldView;
  imageSize: ImageSize;
};

const focusValueInput = (fieldId: string) => {
  document.getElementById(extractedValueInputId(fieldId))?.focus();
};

/** A field still being read has no value to go to; the list says it is being read. */
export const ResultFieldBox = ({ field, imageSize }: ResultFieldBoxProps) => {
  if (field.displayStatus === 'reading') {
    return (
      <div
        aria-hidden="true"
        className="result-box result-box--reading"
        style={toOverlayPosition(field.box, imageSize)}
      />
    );
  }
  return <ReadFieldBox field={field} imageSize={imageSize} />;
};

const ReadFieldBox = ({ field, imageSize }: { field: ExtractedFieldView; imageSize: ImageSize }) => {
  const { t } = useTranslation('extraction');
  const statusText = t(`common:fieldStatus.${field.displayStatus}`);
  const isSignature = field.fieldType === 'signature';
  const valueText = isSignature ? t(signatureStateKey(field)) : field.displayValue || t('result.noValue');

  return (
    <button
      type="button"
      className={`result-box result-box--${field.displayStatus}`}
      style={toOverlayPosition(field.box, imageSize)}
      aria-label={t('result.boxLabel', {
        label: field.label || field.key,
        value: valueText,
        status: statusText,
      })}
      onClick={() => focusValueInput(field.fieldId)}
    />
  );
};
