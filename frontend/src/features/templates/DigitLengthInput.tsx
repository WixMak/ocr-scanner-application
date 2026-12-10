const MIN_DIGIT_LENGTH = 1;

type DigitLengthInputProps = {
  id: string;
  label: string;
  /** No length means no limit. */
  length: number | undefined;
  describedBy: string | undefined;
  isInvalid: boolean;
  onFocus?: () => void;
  onChange: (length: number | undefined) => void;
};

export const DigitLengthInput = ({
  id,
  label,
  length,
  describedBy,
  isInvalid,
  onFocus,
  onChange,
}: DigitLengthInputProps) => {
  const changeLength = (rawValue: string) => {
    const parsed = Number.parseInt(rawValue, 10);
    onChange(Number.isNaN(parsed) ? undefined : Math.max(parsed, MIN_DIGIT_LENGTH));
  };

  return (
    <div className="form-control">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input input--mono"
        type="number"
        inputMode="numeric"
        min={MIN_DIGIT_LENGTH}
        value={length ?? ''}
        aria-invalid={isInvalid ? true : undefined}
        aria-describedby={describedBy}
        onFocus={onFocus}
        onChange={(event) => changeLength(event.target.value)}
      />
    </div>
  );
};
