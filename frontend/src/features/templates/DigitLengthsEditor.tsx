import { useTranslation } from 'react-i18next';
import type { DigitsFormFormat } from '../../api/schemas';
import { DigitLengthInput } from './DigitLengthInput';
import { hasDigitLengthsTheWrongWayRound } from './templateValidation';

type DigitLengthsEditorProps = {
  idPrefix: string;
  format: DigitsFormFormat;
  /** Lengths the wrong way round are only flagged once someone has tried to save. */
  shouldShowProblems: boolean;
  onFocus?: () => void;
  onChange: (format: DigitsFormFormat) => void;
};

export const DigitLengthsEditor = ({
  idPrefix,
  format,
  shouldShowProblems,
  onFocus,
  onChange,
}: DigitLengthsEditorProps) => {
  const { t } = useTranslation('templates');
  const errorId = `${idPrefix}-digit-length-error`;
  const isInvalid = shouldShowProblems && hasDigitLengthsTheWrongWayRound(format);
  const describedBy = isInvalid ? errorId : undefined;

  return (
    <div className="field-row__digit-lengths">
      <DigitLengthInput
        id={`${idPrefix}-min-digits`}
        label={t('field.minDigits')}
        length={format.minLength}
        describedBy={describedBy}
        isInvalid={isInvalid}
        onFocus={onFocus}
        onChange={(minLength) => onChange({ ...format, minLength })}
      />
      <DigitLengthInput
        id={`${idPrefix}-max-digits`}
        label={t('field.maxDigits')}
        length={format.maxLength}
        describedBy={describedBy}
        isInvalid={isInvalid}
        onFocus={onFocus}
        onChange={(maxLength) => onChange({ ...format, maxLength })}
      />
      {isInvalid && (
        <p id={errorId} className="field-error field-row__digit-length-error">
          {t('validation.digitLengths')}
        </p>
      )}
    </div>
  );
};
