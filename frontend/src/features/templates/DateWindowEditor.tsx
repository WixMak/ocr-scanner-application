import { useTranslation } from 'react-i18next';
import type { DateWindowFormFormat } from '../../api/schemas';
import { DigitLengthInput } from './DigitLengthInput';

type DateWindowEditorProps = {
  idPrefix: string;
  format: DateWindowFormFormat;
  onChange: (format: DateWindowFormFormat) => void;
};

/** How far back a date may be, and whether it may be in the future. Every date must be real. */
export const DateWindowEditor = ({ idPrefix, format, onChange }: DateWindowEditorProps) => {
  const { t } = useTranslation('templates');
  const monthsInputId = `${idPrefix}-max-age-months`;
  const monthsHintId = `${monthsInputId}-hint`;
  const futureDatesInputId = `${idPrefix}-allows-future-dates`;

  return (
    <div className="format-row__date-window">
      <div>
        <DigitLengthInput
          id={monthsInputId}
          label={t('formFormats.maxAgeMonths')}
          length={format.maxAgeMonths}
          describedBy={monthsHintId}
          isInvalid={false}
          onChange={(maxAgeMonths) => onChange({ ...format, maxAgeMonths })}
        />
        <p id={monthsHintId} className="hint">
          {t('formFormats.maxAgeMonthsHint')}
        </p>
      </div>
      <div className="checkbox-control">
        <input
          id={futureDatesInputId}
          type="checkbox"
          checked={format.allowsFutureDates}
          onChange={(event) => onChange({ ...format, allowsFutureDates: event.target.checked })}
        />
        <label htmlFor={futureDatesInputId}>{t('formFormats.allowsFutureDates')}</label>
      </div>
    </div>
  );
};
