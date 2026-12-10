import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type {
  FieldFormat,
  FixedFieldFormat,
  FollowsChoiceFormat,
  FormFormat,
  TemplateField,
} from '../../api/schemas';
import { FixedFormatOptions } from './FixedFormatOptions';
import { FollowsChoiceOptions } from './FollowsChoiceOptions';
import { canHaveFormat } from './formFormats';
import {
  FOLLOWS_CHOICE_PREFIX,
  followsChoiceSelectValue,
  NO_FORMAT,
  parseFixedFormatSelectValue,
  toFixedFormatSelectValue,
} from './formatSelectValue';
import { OptionFormatEditor } from './OptionFormatEditor';

export const fieldFormatInputId = (fieldId: string): string => `field-${fieldId}-format`;

const toSelectValue = (format: FieldFormat | undefined): string =>
  format?.kind === 'followsChoice'
    ? followsChoiceSelectValue(format.choiceFieldId)
    : toFixedFormatSelectValue(format);

const toFormat = (selectValue: string): FieldFormat | undefined => {
  if (selectValue.startsWith(FOLLOWS_CHOICE_PREFIX)) {
    const choiceFieldId = selectValue.slice(FOLLOWS_CHOICE_PREFIX.length);
    return { kind: 'followsChoice', choiceFieldId, formatsByOption: {} };
  }
  return parseFixedFormatSelectValue(selectValue);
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

const describeFormFormat = (formFormat: FormFormat, t: TFunction<'templates'>): string => {
  if (formFormat.kind === 'pattern') {
    return t('field.formatHints.form.pattern', { pattern: formFormat.pattern });
  }
  return t(`field.formatHints.form.${formFormat.kind}`, { name: formFormat.name });
};

const describeFormat = (
  format: FieldFormat | undefined,
  formFormats: readonly FormFormat[],
  t: TFunction<'templates'>,
): string => {
  if (format?.kind === 'followsChoice') {
    return t('field.formatHints.followsChoice');
  }
  if (format?.kind === 'common') {
    return t(`field.formatHints.common.${format.name}`);
  }
  const formFormat = formFormats.find(({ id }) => id === format?.formFormatId);
  return formFormat ? describeFormFormat(formFormat, t) : t('field.formatHints.none');
};

type FieldFormatEditorProps = {
  field: TemplateField;
  /** The choice fields of the template, which a format can follow. */
  choiceFields: TemplateField[];
  /** The template's own formats, which a field can use by name. */
  formFormats: readonly FormFormat[];
  onFocus: () => void;
  onChange: (format: FieldFormat | undefined) => void;
};

export const FieldFormatEditor = ({
  field,
  choiceFields,
  formFormats,
  onFocus,
  onChange,
}: FieldFormatEditorProps) => {
  const { t } = useTranslation('templates');
  if (!canHaveFormat(field.fieldType)) {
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
          <FixedFormatOptions fieldType={field.fieldType} formFormats={formFormats} />
          <FollowsChoiceOptions choiceFields={choiceFields} />
        </select>
        <p id={formatHintId} className="hint">
          {describeFormat(format, formFormats, t)}
        </p>
      </div>
      {format?.kind === 'followsChoice' && followedChoiceField && (
        <div className="field-row__option-formats">
          {followedChoiceField.options.map((option) => (
            <OptionFormatEditor
              key={option.id}
              idPrefix={`field-${field.id}-option-${option.id}`}
              option={option}
              fieldType={field.fieldType}
              formFormats={formFormats}
              format={format.formatsByOption[option.id]}
              onFocus={onFocus}
              onChange={(optionFormat) => onChange(withOptionFormat(format, option.id, optionFormat))}
            />
          ))}
        </div>
      )}
    </div>
  );
};
