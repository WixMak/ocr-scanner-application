import { useTranslation } from 'react-i18next';
import type { ChoiceOption, FieldType, FixedFieldFormat, FormFormat } from '../../api/schemas';
import { FixedFormatOptions } from './FixedFormatOptions';
import { NO_FORMAT, parseFixedFormatSelectValue, toFixedFormatSelectValue } from './formatSelectValue';

type OptionFormatEditorProps = {
  idPrefix: string;
  option: ChoiceOption;
  fieldType: FieldType;
  formFormats: readonly FormFormat[];
  format: FixedFieldFormat | undefined;
  onFocus: () => void;
  onChange: (format: FixedFieldFormat | undefined) => void;
};

/** The format a field takes when this option of the choice it follows is ticked. */
export const OptionFormatEditor = ({
  idPrefix,
  option,
  fieldType,
  formFormats,
  format,
  onFocus,
  onChange,
}: OptionFormatEditorProps) => {
  const { t } = useTranslation('templates');
  const selectId = `${idPrefix}-format`;

  return (
    <div className="field-row__option-format">
      <div className="form-control">
        <label htmlFor={selectId}>{t('field.optionFormat', { option: option.label })}</label>
        <select
          id={selectId}
          className="select"
          value={toFixedFormatSelectValue(format)}
          onFocus={onFocus}
          onChange={(event) => onChange(parseFixedFormatSelectValue(event.target.value))}
        >
          <option value={NO_FORMAT}>{t('field.formats.none')}</option>
          <FixedFormatOptions fieldType={fieldType} formFormats={formFormats} />
        </select>
      </div>
    </div>
  );
};
