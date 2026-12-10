import { Plus } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { FormFormat } from '../../api/schemas';
import { FormFormatRow } from './FormFormatRow';
import type { FormFormatProblem } from './templateValidation';
import type { FormFormatActions } from './useFieldEditor';

const NO_PROBLEMS: readonly FormFormatProblem[] = [];

type FormFormatsEditorProps = {
  formFormats: FormFormat[];
  problems: ReadonlyMap<string, FormFormatProblem[]>;
  addedFormFormatId: string | null;
  actions: FormFormatActions;
};

/** Rules for this form only, which any field they suit can use as its format. */
export const FormFormatsEditor = ({
  formFormats,
  problems,
  addedFormFormatId,
  actions,
}: FormFormatsEditorProps) => {
  const { t } = useTranslation('templates');
  const headingRef = useRef<HTMLHeadingElement>(null);

  const rowActions: FormFormatActions = {
    ...actions,
    remove: (formFormatId) => {
      actions.remove(formFormatId);
      headingRef.current?.focus();
    },
  };

  return (
    <section className="panel form-formats" aria-labelledby="form-formats-heading">
      <div className="panel__header">
        <h2 id="form-formats-heading" ref={headingRef} tabIndex={-1} className="panel__title">
          {t('formFormats.heading')}
        </h2>
        <button type="button" className="button button--secondary button--small" onClick={actions.add}>
          <Plus aria-hidden="true" className="icon icon--sm" />
          {t('formFormats.add')}
        </button>
      </div>
      <p className="hint">{t('formFormats.intro')}</p>
      {formFormats.length === 0 ? (
        <p className="empty-state">{t('formFormats.empty')}</p>
      ) : (
        <ul className="field-list form-formats__list">
          {formFormats.map((formFormat) => (
            <FormFormatRow
              key={formFormat.id}
              formFormat={formFormat}
              problems={problems.get(formFormat.id) ?? NO_PROBLEMS}
              shouldFocusName={formFormat.id === addedFormFormatId}
              actions={rowActions}
            />
          ))}
        </ul>
      )}
    </section>
  );
};
