import type { FormFormat } from '../../api/schemas';
import { DateWindowEditor } from './DateWindowEditor';
import { DigitLengthsEditor } from './DigitLengthsEditor';
import { PatternInput } from './PatternInput';
import type { FormFormatProblem } from './templateValidation';

type FormFormatRuleEditorProps = {
  idPrefix: string;
  format: FormFormat;
  /** Only given once someone has tried to save. */
  problems: readonly FormFormatProblem[];
  onChange: (format: FormFormat) => void;
};

/** The settings of the rule, which differ with its kind. */
export const FormFormatRuleEditor = ({
  idPrefix,
  format,
  problems,
  onChange,
}: FormFormatRuleEditorProps) => {
  if (format.kind === 'pattern') {
    return (
      <PatternInput
        id={`${idPrefix}-pattern`}
        format={format}
        problems={problems}
        onChange={onChange}
      />
    );
  }
  if (format.kind === 'digits') {
    return (
      <DigitLengthsEditor
        idPrefix={idPrefix}
        format={format}
        shouldShowProblems={problems.includes('digitLengths')}
        onChange={onChange}
      />
    );
  }
  return <DateWindowEditor idPrefix={idPrefix} format={format} onChange={onChange} />;
};
