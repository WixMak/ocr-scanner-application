import { useTranslation } from 'react-i18next';
import {
  FORMATS_BY_FIELD_TYPE,
  fieldFormatKindSchema,
  type FieldFormat,
  type FixedFieldFormat,
  type FollowsChoiceFormat,
  type TemplateField,
} from '../../api/schemas';
import { DigitLengthsEditor } from './DigitLengthsEditor';
import { OptionFormatEditor } from './OptionFormatEditor';

const NO_FORMAT = 'none';
const FOLLOWS_CHOICE_PREFIX = 'follows:';

export const fieldFormatInputId = (fieldId: string): string => `field-${fieldId}-format`;

const toSelectValue = (format: FieldFormat | undefined): string => {
  if (format === undefined) {
    return NO_FORMAT;
  }
  return format.kind === 'followsChoice'
    ? `${FOLLOWS_CHOICE_PREFIX}${format.choiceFieldId}`
    : format.kind;
};

const toFormat = (selectValue: string): FieldFormat | undefined => {
  if (selectValue.startsWith(FOLLOWS_CHOICE_PREFIX)) {
    const choiceFieldId = selectValue.slice(FOLLOWS_CHOICE_PREFIX.length);
    return { kind: 'followsChoice', choiceFieldId, formatsByOption: {} };
  }
  const parsed = fieldFormatKindSchema.safeParse(selectValue);
  return parsed.success ? { kind: parsed.data } : undefined;
};

const withOptionFormat = (
  format: FollowsChoiceFormat,
  optionId: string,
  optionFormat: FixedFieldFormat | undefined,
): FollowsChoiceFormat => {
  const otherOptionFormats = Object.entries(format.formatsByOption).filter(
    ([formatOptionId]) => formatOptionId !== optionId,
  );
  const optionFormats =
    optionFormat === undefined
      ? otherOptionFormats
      : [...otherOptionFormats, [optionId, optionFormat] as const];
  return { ...format, formatsByOption: Object.fromEntries(optionFormats) };
};

const nameOf = (field: TemplateField): string => field.label || field.key;

type FieldFormatEditorProps = {
  field: TemplateField;
  /** The choice fields of the template, which a format can follow. */
  choiceFields: TemplateField[];
  shouldShowProblems: boolean;
  onFocus: () => void;
  onChange: (format: FieldFormat | undefined) => void;
};

/** Choice and signature fields have no value to check, so they get no format. */
export const FieldFormatEditor = ({
  field,
  choiceFields,
  shouldShowProblems,
  onFocus,
  onChange,
}: FieldFormatEditorProps) => {
  const { t } = useTranslation('templates');
  const suitableFormats = FORMATS_BY_FIELD_TYPE[field.fieldType];
  if (suitableFormats.length === 0) {
    return null;
  }
  const { format } = field;
  const formatInputId = fieldFormatInputId(field.id);
  const formatHintId = `${formatInputId}-hint`;
  const followedChoiceField =
    format?.kind === 'followsChoice'
      ? choiceFields.find((choiceField) => choiceField.id === format.choiceFieldId)
      : undefined;

  return (
    <div className="field-row__format">
      <div className="form-control">
        <label htmlFor={formatInputId}>{t('field.format')}</label>
        <select
          id={formatInputId}
          className="select"
          value={toSelectValue(format)}
          aria-describedby={formatHintId}
          onFocus={onFocus}
          onChange={(event) => onChange(toFormat(event.target.value))}
        >
          <option value={NO_FORMAT}>{t('field.formats.none')}</option>
          {suitableFormats.map((kind) => (
            <option key={kind} value={kind}>
              {t(`field.formats.${kind}`)}
            </option>
          ))}
          {choiceFields.map((choiceField) => (
            <option key={choiceField.id} value={`${FOLLOWS_CHOICE_PREFIX}${choiceField.id}`}>
              {t('field.formats.followsChoice', { choice: nameOf(choiceField) })}
            </option>
          ))}
        </select>
        <p id={formatHintId} className="hint">
          {t(`field.formatHints.${format?.kind ?? NO_FORMAT}`)}
        </p>
      </div>
      {format?.kind === 'digits' && (
        <DigitLengthsEditor
          idPrefix={`field-${field.id}`}
          format={format}
          shouldShowProblems={shouldShowProblems}
          onFocus={onFocus}
          onChange={onChange}
        />
      )}
      {format?.kind === 'followsChoice' && followedChoiceField && (
        <div className="field-row__option-formats">
          {followedChoiceField.options.map((option) => (
            <OptionFormatEditor
              key={option.id}
              idPrefix={`field-${field.id}-option-${option.id}`}
              option={option}
              fieldType={field.fieldType}
              format={format.formatsByOption[option.id]}
              shouldShowProblems={shouldShowProblems}
              onFocus={onFocus}
              onChange={(optionFormat) => onChange(withOptionFormat(format, option.id, optionFormat))}
            />
          ))}
        </div>
      )}
    </div>
  );
};
