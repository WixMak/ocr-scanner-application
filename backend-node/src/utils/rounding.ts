const HALF = 0.5;

/** Rounds .5 to the nearest even integer, as the detection rules were tuned with. */
export const roundHalfToEven = (value: number): number => {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction < HALF) {
    return floor;
  }
  if (fraction > HALF) {
    return floor + 1;
  }
  return floor % 2 === 0 ? floor : floor + 1;
};

export const roundToDecimals = (value: number, decimals: number): number =>
  Number(value.toFixed(decimals));
