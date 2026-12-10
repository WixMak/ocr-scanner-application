import { useTranslation } from 'react-i18next';
import {
  COMMON_FORMATS_BY_FIELD_TYPE,
  type FieldType,
  type FormFormat,
} from '../../api/schemas';
import { formFormatsSuiting } from './formFormats';
import { commonFormatSelectValue, formFormatSelectValue } from './formatSelectValue';

type FixedFormatOptionsProps = {
  fieldType: FieldType;
  formFormats: readonly FormFormat[];
};

/** The common formats and this form's own formats that suit the field type, in two groups. */
export const FixedFormatOptions = ({ fieldType, formFormats }: FixedFormatOptionsProps) => {
  const { t } = useTranslation('templates');
  const commonFormatNames = COMMON_FORMATS_BY_FIELD_TYPE[fieldType];
  const suitingFormFormats = formFormatsSuiting(fieldType, formFormats);

  return (
    <>
      {commonFormatNames.length > 0 && (
        <optgroup label={t('field.formatGroups.common')}>
          {commonFormatNames.map((name) => (
            <option key={name} value={commonFormatSelectValue(name)}>
              {t(`field.commonFormats.${name}`)}
            </option>
          ))}
        </optgroup>
      )}
      {suitingFormFormats.length > 0 && (
        <optgroup label={t('field.formatGroups.form')}>
          {suitingFormFormats.map((formFormat) => (
            <option key={formFormat.id} value={formFormatSelectValue(formFormat.id)}>
              {formFormat.name || t('formFormats.unnamed')}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
};
