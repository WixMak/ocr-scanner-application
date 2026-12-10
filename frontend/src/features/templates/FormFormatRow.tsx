import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FORM_FORMAT_KINDS, formFormatKindSchema, type FormFormat } from '../../api/schemas';
import { createFormFormat } from './formFormats';
import { FormFormatRuleEditor } from './FormFormatRuleEditor';
import { FORMAT_NAME_MAX_LENGTH, type FormFormatProblem } from './templateValidation';
import type { FormFormatActions } from './useFieldEditor';

const formFormatIdPrefix = (formFormatId: string): string => `form-format-${formFormatId}`;

/** The inputs an error summary links to for each problem a form format can have. */
export const formFormatProblemInputId = (formFormatId: string, problem: FormFormatProblem): string => {
  const idPrefix = formFormatIdPrefix(formFormatId);
  if (problem === 'nameRequired') {
    return `${idPrefix}-name`;
  }
  return problem === 'digitLengths' ? `${idPrefix}-min-digits` : `${idPrefix}-pattern`;
};

const focusElement = (element: HTMLElement | null) => element?.focus();

type FormFormatRowProps = {
  formFormat: FormFormat;
  /** Only given once someone has tried to save. */
  problems: readonly FormFormatProblem[];
  shouldFocusName: boolean;
  actions: FormFormatActions;
};

export const FormFormatRow = ({
  formFormat,
  problems,
  shouldFocusName,
  actions,
}: FormFormatRowProps) => {
  const { t } = useTranslation('templates');
  const idPrefix = formFormatIdPrefix(formFormat.id);
  const nameInputId = formFormatProblemInputId(formFormat.id, 'nameRequired');
  const nameHintId = `${nameInputId}-hint`;
  const nameErrorId = `${nameInputId}-error`;
  const isNameMissing = problems.includes('nameRequired');
  const displayName = formFormat.name || t('formFormats.unnamed');

  const changeKind = (rawValue: string) => {
    const parsed = formFormatKindSchema.safeParse(rawValue);
    if (parsed.success) {
      actions.update(createFormFormat(parsed.data, formFormat));
    }
  };

  return (
    <li className="format-row">
      <fieldset className="field-row__fieldset">
        <legend className="field-row__legend">{displayName}</legend>
        <div className="field-row__grid">
          <div className="form-control">
            <label htmlFor={nameInputId}>{t('formFormats.name')}</label>
            <input
              id={nameInputId}
              ref={shouldFocusName ? focusElement : undefined}
              className="input"
              value={formFormat.name}
              maxLength={FORMAT_NAME_MAX_LENGTH}
              aria-invalid={isNameMissing ? true : undefined}
              aria-describedby={isNameMissing ? `${nameHintId} ${nameErrorId}` : nameHintId}
              onChange={(event) => actions.update({ ...formFormat, name: event.target.value })}
            />
            <p id={nameHintId} className="hint">
              {t('formFormats.nameHint')}
            </p>
            {isNameMissing && (
              <p id={nameErrorId} className="field-error">
                {t('validation.formFormat.nameRequired')}
              </p>
            )}
          </div>
          <div className="form-control">
            <label htmlFor={`${idPrefix}-kind`}>{t('formFormats.kind')}</label>
            <select
              id={`${idPrefix}-kind`}
              className="select"
              value={formFormat.kind}
              onChange={(event) => changeKind(event.target.value)}
            >
              {FORM_FORMAT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`formFormats.kinds.${kind}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <FormFormatRuleEditor
          idPrefix={idPrefix}
          format={formFormat}
          problems={problems}
          onChange={actions.update}
        />
        <button
          type="button"
          className="button button--ghost-danger button--small"
          onClick={() => actions.remove(formFormat.id)}
        >
          <Trash2 aria-hidden="true" className="icon icon--sm" />
          {t('formFormats.remove', { name: displayName })}
        </button>
      </fieldset>
    </li>
  );
};
