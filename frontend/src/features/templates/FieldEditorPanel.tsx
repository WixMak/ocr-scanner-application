import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { PageSize, TemplateField } from '../../api/schemas';
import { pageAt } from '../../utils/pages';
import { toImageSize } from './boxGeometry';
import { FieldEditorRow } from './FieldEditorRow';
import type { FieldKeyProblem } from './templateValidation';
import type { FieldEditorActions } from './useFieldEditor';

type FieldEditorPanelProps = {
  fields: TemplateField[];
  keyProblems: ReadonlyMap<string, FieldKeyProblem>;
  digitLengthProblemFieldIds: ReadonlySet<string>;
  selectedFieldId: string | null;
  addedFieldId: string | null;
  pages: PageSize[];
  currentPageIndex: number;
  actions: FieldEditorActions;
};

export const FieldEditorPanel = ({
  fields,
  keyProblems,
  digitLengthProblemFieldIds,
  selectedFieldId,
  addedFieldId,
  pages,
  currentPageIndex,
  actions,
}: FieldEditorPanelProps) => {
  const { t } = useTranslation('templates');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fieldsOnPage = fields.filter((field) => field.pageIndex === currentPageIndex);
  const choiceFields = fields.filter((field) => field.fieldType === 'choice');

  const rowActions: FieldEditorActions = {
    ...actions,
    remove: (fieldId) => {
      actions.remove(fieldId);
      headingRef.current?.focus();
    },
  };

  const renderFields = () => {
    if (fieldsOnPage.length === 0) {
      return <p className="empty-state">{t('editor.noFields')}</p>;
    }
    return (
      <ul className="field-list">
        {fieldsOnPage.map((field) => (
          <FieldEditorRow
            key={field.id}
            field={field}
            problems={{
              key: keyProblems.get(field.id),
              hasWrongDigitLengths: digitLengthProblemFieldIds.has(field.id),
            }}
            choiceFields={choiceFields}
            isSelected={field.id === selectedFieldId}
            shouldFocusKey={field.id === addedFieldId}
            imageSize={toImageSize(pageAt(pages, field.pageIndex))}
            actions={rowActions}
          />
        ))}
      </ul>
    );
  };

  return (
    <section className="panel editor__fields" aria-labelledby="editor-fields-heading">
      <h2 id="editor-fields-heading" ref={headingRef} tabIndex={-1} className="panel__title">
        {t('editor.fieldsHeading', { count: fieldsOnPage.length })}
      </h2>
      {renderFields()}
    </section>
  );
};
