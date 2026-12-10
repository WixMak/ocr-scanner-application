import { useTranslation } from 'react-i18next';
import type { PatternFormFormat } from '../../api/schemas';
import { FORMAT_PATTERN_MAX_LENGTH, type FormFormatProblem } from './templateValidation';

type PatternProblem = Extract<FormFormatProblem, 'patternRequired' | 'patternHasSpaces'>;

const isPatternProblem = (problem: FormFormatProblem): problem is PatternProblem =>
  problem === 'patternRequired' || problem === 'patternHasSpaces';

type PatternInputProps = {
  id: string;
  format: PatternFormFormat;
  /** Only given once someone has tried to save. */
  problems: readonly FormFormatProblem[];
  onChange: (format: PatternFormFormat) => void;
};

export const PatternInput = ({ id, format, problems, onChange }: PatternInputProps) => {
  const { t } = useTranslation('templates');
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const problem = problems.find(isPatternProblem);

  return (
    <div className="form-control">
      <label htmlFor={id}>{t('formFormats.pattern')}</label>
      <input
        id={id}
        className="input input--mono"
        value={format.pattern}
        maxLength={FORMAT_PATTERN_MAX_LENGTH}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${hintId} ${errorId}` : hintId}
        onChange={(event) => onChange({ ...format, pattern: event.target.value })}
      />
      <p id={hintId} className="hint">
        {t('formFormats.patternHint')}
      </p>
      {problem && (
        <p id={errorId} className="field-error">
          {t(`validation.formFormat.${problem}`)}
        </p>
      )}
    </div>
  );
};
