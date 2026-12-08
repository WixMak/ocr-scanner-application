import { useTranslation } from 'react-i18next';
import type { BoxCheck } from '../../api/schemas';

type BoxCheckSummaryProps = {
  boxCheck: BoxCheck;
  formatConfidence: (confidence: number) => string;
};

/** What the box classifier saw in one field. It is for comparing only: it changed nothing. */
export const BoxCheckSummary = ({ boxCheck, formatConfidence }: BoxCheckSummaryProps) => {
  const { t } = useTranslation('extraction');

  if (boxCheck.kind === 'choice') {
    return (
      <ul className="box-check__options">
        {boxCheck.options.map((option) => (
          <li key={option.optionId}>
            {t('boxCheck.option', {
              option: option.label,
              answer: t(`boxCheck.ticks.${option.tick.label}`),
              confidence: formatConfidence(option.tick.confidence),
            })}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      {t('boxCheck.answer', {
        answer: t(`boxCheck.states.${boxCheck.state.label}`),
        confidence: formatConfidence(boxCheck.state.confidence),
      })}
      {boxCheck.state.label === 'normal' && (
        <>
          {' · '}
          {t('boxCheck.answer', {
            answer: t(`boxCheck.scripts.${boxCheck.script.label}`),
            confidence: formatConfidence(boxCheck.script.confidence),
          })}
        </>
      )}
    </>
  );
};
