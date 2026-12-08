import { formatDurationInSeconds } from './formatDuration';

describe('formatDurationInSeconds', () => {
  it('shows milliseconds as seconds with at most one decimal place', () => {
    expect(formatDurationInSeconds(3420, 'en')).toBe('3.4s');
    expect(formatDurationInSeconds(12000, 'en')).toBe('12s');
    expect(formatDurationInSeconds(0, 'en')).toBe('0s');
  });

  it('uses the locale’s unit', () => {
    expect(formatDurationInSeconds(3420, 'zh-CN')).toBe('3.4秒');
  });
});
