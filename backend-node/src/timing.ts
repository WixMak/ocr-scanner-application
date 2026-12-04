export const startTimer = (): number => performance.now();

export const millisecondsSince = (startedAt: number): number =>
  Math.round(performance.now() - startedAt);
