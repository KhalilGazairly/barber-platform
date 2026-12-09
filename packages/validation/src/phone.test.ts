import { normalizePhone } from './phone';

describe('normalizePhone', () => {
  it.each([
    ['01012345678', '+201012345678'],
    ['010 1234 5678', '+201012345678'],
    ['+20 10 1234 5678', '+201012345678'],
    ['00201012345678', '+201012345678'],
    ['٠١٠١٢٣٤٥٦٧٨', '+201012345678'],
    ['01112345678', '+201112345678'],
    ['01512345678', '+201512345678'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['', 'abc', '123', '0101234', '+2010123456789999'])('rejects %s', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});
