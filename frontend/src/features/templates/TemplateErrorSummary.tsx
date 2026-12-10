import type { MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { FormFormat, TemplateField } from '../../api/schemas';
import { fieldKeyInputId } from './FieldEditorRow';
import { formFormatProblemInputId } from './FormFormatRow';
import type { TemplateValidation } from './templateValidation';

const focusOnMount = (summary: HTMLDivElement | null) => summary?.focus();

type TemplateErrorSummaryProps = {
  validation: TemplateValidation;
  fields: TemplateField[];
  formFormats: FormFormat[];
  nameInputId: string;
  onShowField: (fieldId: string) => void;
};

export const TemplateErrorSummary = ({
  validation,
  fields,
  formFormats,
  nameInputId,
  onShowField,
}: TemplateErrorSummaryProps) => {
  const { t } = useTranslation('templates');

  // The field's input only exists while its page is shown, so switch page before focusing it.
  const showFieldInput = (event: MouseEvent<HTMLAnchorElement>, fieldId: string, inputId: string) => {
    event.preventDefault();
    flushSync(() => onShowField(fieldId));
    document.getElementById(inputId)?.focus();
  };

  const fieldProblems = fields.flatMap((field) => {
    const problem = validation.keyProblems.get(field.id);
    return problem ? [{ field, problem }] : [];
  });
  const formFormatProblems = formFormats.flatMap((formFormat) =>
    (validation.formFormatProblems.get(formFormat.id) ?? []).map((problem) => ({
      formFormat,
      problem,
      inputId: formFormatProblemInputId(formFormat.id, problem),
    })),
  );
  const describeField = (field: TemplateField): string =>
    field.label || field.key || t('validation.unnamedField');

  // The formats are always on screen, so their inputs only need focus.
  const focusFormatInput = (event: MouseEvent<HTMLAnchorElement>, inputId: string) => {
    event.preventDefault();
    document.getElementById(inputId)?.focus();
  };

  return (
    <div
      ref={focusOnMount}
      tabIndex={-1}
      role="alert"
      aria-labelledby="error-summary-heading"
      className="error-summary"
    >
      <h2 id="error-summary-heading" className="error-summary__title">
        {t('validation.summaryHeading')}
      </h2>
      <ul className="error-summary__list">
        {validation.isNameMissing && (
          <li>
            <a href={`#${nameInputId}`}>{t('validation.nameRequired')}</a>
          </li>
        )}
        {fieldProblems.map(({ field, problem }) => (
          <li key={field.id}>
            <a
              href={`#${fieldKeyInputId(field.id)}`}
              onClick={(event) => showFieldInput(event, field.id, fieldKeyInputId(field.id))}
            >
              {t(`validation.summaryKey.${problem}`, { name: describeField(field) })}
            </a>
          </li>
        ))}
        {formFormatProblems.map(({ formFormat, problem, inputId }) => (
          <li key={`${formFormat.id}-${problem}`}>
            <a href={`#${inputId}`} onClick={(event) => focusFormatInput(event, inputId)}>
              {t(`validation.summaryFormFormat.${problem}`, {
                name: formFormat.name || t('validation.unnamedFormat'),
              })}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
};
