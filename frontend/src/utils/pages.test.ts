import { pageAt } from './pages';

describe('pageAt', () => {
  it('returns the page at the index', () => {
    expect(pageAt(['first', 'second'], 1)).toBe('second');
  });

  it('refuses a page that does not exist', () => {
    expect(() => pageAt(['first'], 1)).toThrow(RangeError);
  });
});
