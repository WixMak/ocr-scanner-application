import { Check, Circle, LoaderCircle, X, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  stageNumber,
  stateOfStage,
  WORKFLOW_STAGES,
  workflowFraction,
  type FieldCount,
  type StageState,
  type WorkflowStage,
} from './workflowStages';

const HEADING_ID = 'extraction-steps-heading';
const PERCENT = 100;

const STATE_ICONS: Record<StageState, LucideIcon> = {
  finished: Check,
  current: LoaderCircle,
  failed: X,
  waiting: Circle,
};

type ExtractionStepBarProps = {
  stage: WorkflowStage;
  hasFailed: boolean;
  /** Null until the server says which fields there are to read. */
  fieldCount: FieldCount | null;
};

/** Only a change of stage is announced, so screen readers are not interrupted by every field. */
export const ExtractionStepBar = ({ stage, hasFailed, fieldCount }: ExtractionStepBarProps) => {
  const { t } = useTranslation('extraction');
  const percent = Math.round(workflowFraction(stage, fieldCount) * PERCENT);
  const stagePosition = {
    number: stageNumber(stage),
    total: WORKFLOW_STAGES.length,
    stage: t(`steps.stages.${stage}`),
  };

  return (
    <section className="panel step-bar" aria-labelledby={HEADING_ID}>
      <h2 id={HEADING_ID} className="step-bar__heading">
        {t('steps.heading')}
      </h2>
      <progress
        className="step-bar__progress"
        max={PERCENT}
        value={percent}
        aria-labelledby={HEADING_ID}
        aria-valuetext={t('steps.percentDone', { percent })}
      />
      <ol className="step-bar__stages">
        {WORKFLOW_STAGES.map((workflowStage) => {
          const state = stateOfStage(workflowStage, { currentStage: stage, hasFailed });
          const Icon = STATE_ICONS[state];
          const isReadingWithCount = workflowStage === 'readingFields' && fieldCount !== null;
          return (
            <li
              key={workflowStage}
              className={`step-bar__stage step-bar__stage--${state}`}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <Icon aria-hidden="true" className="icon icon--sm" />
              <span>{t(`steps.stages.${workflowStage}`)}</span>
              {isReadingWithCount && (
                <>
                  {' '}
                  <span className="step-bar__count">
                    {t('steps.fieldCount', { read: fieldCount.read, total: fieldCount.total })}
                  </span>
                </>
              )}
              <span className="visually-hidden"> {t(`steps.states.${state}`)}</span>
            </li>
          );
        })}
      </ol>
      <p role="status" className="visually-hidden">
        {t(hasFailed ? 'steps.stoppedAt' : 'steps.now', stagePosition)}
      </p>
    </section>
  );
};
