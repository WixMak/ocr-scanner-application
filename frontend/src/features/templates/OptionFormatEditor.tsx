import { useTranslation } from 'react-i18next';
import {
  FORMATS_BY_FIELD_TYPE,
  fieldFormatKindSchema,
  type ChoiceOption,
  type FieldType,
  type FixedFieldFormat,
} from '../../api/schemas';
import { DigitLengthsEditor } from './DigitLengthsEditor';

const NO_FORMAT = 'none';

type OptionFormatEditorProps = {
  idPrefix: string;
  option: ChoiceOption;
  fieldType: FieldType;
  format: FixedFieldFormat | undefined;
  shouldShowProblems: boolean;
  onFocus: () => void;
  onChange: (format: FixedFieldFormat | undefined) => void;
};

/** The format a field takes when this option of the choice it follows is ticked. */
export const OptionFormatEditor = ({
  idPrefix,
  option,
  fieldType,
  format,
  shouldShowProblems,
  onFocus,
  onChange,
}: OptionFormatEditorProps) => {
  const { t } = useTranslation('templates');
  const selectId = `${idPrefix}-format`;

  const changeFormatKind = (rawValue: string) => {
    const parsed = fieldFormatKindSchema.safeParse(rawValue);
    onChange(parsed.success ? { kind: parsed.data } : undefined);
  };

  return (
    <div className="field-row__option-format">
      <div className="form-control">
        <label htmlFor={selectId}>{t('field.optionFormat', { option: option.label })}</label>
        <select
          id={selectId}
          className="select"
          value={format?.kind ?? NO_FORMAT}
          onFocus={onFocus}
          onChange={(event) => changeFormatKind(event.target.value)}
        >
          <option value={NO_FORMAT}>{t('field.formats.none')}</option>
          {FORMATS_BY_FIELD_TYPE[fieldType].map((kind) => (
            <option key={kind} value={kind}>
              {t(`field.formats.${kind}`)}
            </option>
          ))}
        </select>
      </div>
      {format?.kind === 'digits' && (
        <DigitLengthsEditor
          idPrefix={idPrefix}
          format={format}
          shouldShowProblems={shouldShowProblems}
          onFocus={onFocus}
          onChange={onChange}
        />
      )}
    </div>
  );
};
