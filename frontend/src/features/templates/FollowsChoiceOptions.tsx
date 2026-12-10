import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { TemplateField } from '../../api/schemas';
import { followsChoiceSelectValue } from './formatSelectValue';

const FIRST_TIME_SEEN = 1;

type NamedChoiceField = { choiceField: TemplateField; shownName: string };

const nameOf = (field: TemplateField): string => field.label || field.key;

/** Choice fields that share a name get (2), (3)… after it, so each option can be told apart. */
const nameChoiceFields = (
  choiceFields: readonly TemplateField[],
  t: TFunction<'templates'>,
): NamedChoiceField[] => {
  const timesSeenByName = new Map<string, number>();
  const namedChoiceFields: NamedChoiceField[] = [];
  for (const choiceField of choiceFields) {
    const name = nameOf(choiceField);
    const timesSeen = (timesSeenByName.get(name) ?? 0) + 1;
    timesSeenByName.set(name, timesSeen);
    const shownName =
      timesSeen === FIRST_TIME_SEEN
        ? name
        : t('field.formats.repeatedChoiceName', { name, number: timesSeen });
    namedChoiceFields.push({ choiceField, shownName });
  }
  return namedChoiceFields;
};

type FollowsChoiceOptionsProps = {
  choiceFields: readonly TemplateField[];
};

/** One option for each choice field whose ticked option a field's format can follow. */
export const FollowsChoiceOptions = ({ choiceFields }: FollowsChoiceOptionsProps) => {
  const { t } = useTranslation('templates');
  if (choiceFields.length === 0) {
    return null;
  }

  return (
    <optgroup label={t('field.formatGroups.followsChoice')}>
      {nameChoiceFields(choiceFields, t).map(({ choiceField, shownName }) => (
        <option key={choiceField.id} value={followsChoiceSelectValue(choiceField.id)}>
          {t('field.formats.followsChoice', { choice: shownName })}
        </option>
      ))}
    </optgroup>
  );
};
