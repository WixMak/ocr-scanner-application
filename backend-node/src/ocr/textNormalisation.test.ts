import { stripLeadingLabel } from './textNormalisation.js';

describe('stripLeadingLabel', () => {
  it.each([
    ['the whole label', 'Bank Name 銀行名稱: Hang Seng Bank', 'Bank Name 銀行名稱', 'Hang Seng Bank'],
    ['the English part', 'Bank Name Hang Seng Bank', 'Bank Name 銀行名稱', 'Hang Seng Bank'],
    ['the Chinese part', '銀行名稱：恒生銀行', 'Bank Name 銀行名稱', '恒生銀行'],
    ['both parts in turn', '銀行名稱 Bank Name - HSBC', 'Bank Name 銀行名稱', 'HSBC'],
    ['the label in other case and spacing', 'BANK  NAME: HSBC', 'Bank Name 銀行名稱', 'HSBC'],
    [
      'a part between notes and footnote marks',
      'Upper Limit for Each Payment 5000',
      'Upper Limit for Each Payment³每次付款上限³',
      '5000',
    ],
    ['a label ending in a full stop', 'Bank No. 024', 'Bank No. 銀行編號', '024'],
    ['the label alone', 'Date 日期', 'Date 日期 (DD 日 / MM 月 / YYYY 年)', ''],
  ])('removes %s', (_case, text, label, expected) => {
    expect(stripLeadingLabel(text, label)).toBe(expected);
  });

  it.each([
    ['an answer starting with a word that begins the label', 'Nameplate Ltd', 'Name 姓名'],
    ['an answer with the label later on', 'Chan Tai Man Name', 'Name'],
    ['an answer when the field has no label', 'Chan Tai Man', ''],
    ['an answer ending in a full stop', 'Hang Seng Bank Ltd.', 'Bank Name'],
    ['an answer starting with one character of a Chinese label', '日本', 'Date 日期 (DD 日)'],
  ])('keeps %s', (_case, text, label) => {
    expect(stripLeadingLabel(text, label)).toBe(text);
  });
});
