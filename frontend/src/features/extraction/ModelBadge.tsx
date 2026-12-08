import { useTranslation } from 'react-i18next';
import type { EngineReading } from '../../api/schemas';
import { modelLabelKey } from './extractionView';

const COMB_ENGINE = 'omlx-comb';

type ModelBadgeVariant = 'comb' | 'other' | 'fell-back';

const toVariant = ({ engine, fellBackFrom }: EngineReading): ModelBadgeVariant => {
  if (fellBackFrom !== undefined) {
    return 'fell-back';
  }
  return engine === COMB_ENGINE ? 'comb' : 'other';
};

/** Which model read a value, by its short name; an engine without one shows its own name. */
export const ModelBadge = ({ reading }: { reading: EngineReading }) => {
  const { t } = useTranslation('extraction');

  return (
    <span className={`model-badge model-badge--${toVariant(reading)}`}>
      <span className="visually-hidden">{t('result.readByPrefix')}</span>
      {t(modelLabelKey(reading.engine), { defaultValue: reading.engine })}
    </span>
  );
};
