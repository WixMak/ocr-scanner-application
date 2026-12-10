import { checkCommonFormat } from './commonFormats.js';

describe('checkCommonFormat', () => {
  it.each([
    ['digitsOnly', '0012 3456 789', '00123456789'],
    ['bankNo', '0 0 4', '004'],
    ['branchNo', '123', '123'],
    ['idNumber', 'E 1234567', 'E1234567'],
    ['idNumber', 'k12345678', 'k12345678'],
    ['empfId', '2123 4567 890', '21234567890'],
    ['empfId', '81234567890', '81234567890'],
    ['empfIdEmployer', '81234567890', '81234567890'],
    ['empfIdMember', '21234567890', '21234567890'],
    ['accountNumber', '1234 5678', '12345678'],
    ['email', 'chan.tai.man @ example.com', 'chan.tai.man@example.com'],
    ['hkPhoneNumber', '9123 4567', '91234567'],
    ['hkPhoneNumber', '21234567', '21234567'],
    ['cnPhoneNumber', '138 0013 8000', '13800138000'],
    ['phoneNumber', '0044 20 7946 0000', '00442079460000'],
    ['referenceNumber', 'MP D 1234567890123456', 'MPD1234567890123456'],
    ['referenceNumber', 'MPP1234567890123456', 'MPP1234567890123456'],
    ['chineseName', '陳 大文', '陳大文'],
    ['englishName', '  Chan   Tai-man ', 'Chan Tai-man'],
    ['englishName', "O'Neil Jr.", "O'Neil Jr."],
    ['awdId', '2026-12-10-09.30.15.123456T01', '2026-12-10-09.30.15.123456T01'],
    ['isceeNo', '1234567890123', '1234567890123'],
  ] as const)('accepts a %s written as %s, tidied to %s', (name, read, tidied) => {
    expect(checkCommonFormat(read, name)).toEqual({ value: tidied });
  });

  it.each([
    ['digitsOnly', '12A4', 'notDigits'],
    ['digitsOnly', '', 'notDigits'],
    ['bankNo', '04', 'invalidBankNo'],
    ['bankNo', '0045', 'invalidBankNo'],
    ['branchNo', '12O', 'invalidBranchNo'],
    ['idNumber', 'E123456-7', 'invalidIdNumber'],
    ['empfId', '31234567890', 'invalidEmpfId'],
    ['empfId', '2123456789', 'invalidEmpfId'],
    ['empfIdEmployer', '21234567890', 'invalidEmpfIdEmployer'],
    ['empfIdMember', '81234567890', 'invalidEmpfIdMember'],
    ['accountNumber', '1234567', 'invalidAccountNumber'],
    ['accountNumber', '123456789', 'invalidAccountNumber'],
    ['email', 'chan.tai.man.example.com', 'invalidEmail'],
    ['hkPhoneNumber', '1234 5678', 'invalidHkPhoneNumber'],
    ['hkPhoneNumber', '9123456', 'invalidHkPhoneNumber'],
    ['cnPhoneNumber', '23800138000', 'invalidCnPhoneNumber'],
    ['phoneNumber', '9123-4567', 'invalidPhoneNumber'],
    ['referenceNumber', 'MP|1234567890123456', 'invalidReferenceNumber'],
    ['referenceNumber', 'mpd1234567890123456', 'invalidReferenceNumber'],
    ['chineseName', 'Chan大文', 'invalidChineseName'],
    ['englishName', 'Chan 2', 'invalidEnglishName'],
    ['awdId', '2026-12-10-09x30x15x123456T01', 'invalidAwdId'],
    ['isceeNo', '12345678901234', 'invalidIsceeNo'],
  ] as const)('flags a %s read as %s', (name, read, problem) => {
    expect(checkCommonFormat(read, name).problem).toBe(problem);
  });

  it('keeps a value that does not fit tidied but otherwise as read', () => {
    expect(checkCommonFormat('1234 567', 'accountNumber')).toEqual({
      value: '1234567',
      problem: 'invalidAccountNumber',
    });
  });

  it('checks an HKID check digit and writes it with brackets', () => {
    expect(checkCommonFormat('a 123456 3', 'hkid')).toEqual({ value: 'A123456(3)' });
    expect(checkCommonFormat('A123456(4)', 'hkid')).toEqual({
      value: 'A123456(4)',
      problem: 'invalidHkid',
    });
  });
});
