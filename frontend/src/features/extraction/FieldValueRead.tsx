import { useTranslation } from 'react-i18next';
import { isReadFieldView, signatureStateKey, type ResultFieldView } from './extractionView';

type FieldValueReadProps = {
  field: ResultFieldView;
};

/** A field's value as read, in words for a signature or a blank, for tables that compare checks with it. */
export const FieldValueRead = ({ field }: FieldValueReadProps) => {
  const { t } = useTranslation('extraction');

  if (!isReadFieldView(field)) {
    return t('common:fieldStatus.reading');
  }
  if (field.fieldType === 'signature') {
    return t(signatureStateKey(field));
  }
  return field.value || t('result.noValue');
};
