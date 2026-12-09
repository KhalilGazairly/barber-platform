import { D, allocate, computeLine, invoiceTotals } from './money';

const noTax = { enabled: false, rate: 14, inclusive: true };

describe('money', () => {
  it('computes lines without tax', () => {
    const l = computeLine({ quantity: 2, unit_price: '75.50', discount_amount: '10' }, noTax);
    expect(l.line_subtotal.toFixed(2)).toBe('151.00');
    expect(l.line_total.toFixed(2)).toBe('141.00');
    expect(l.tax_amount.toFixed(2)).toBe('0.00');
  });

  it('extracts inclusive VAT (14%)', () => {
    const l = computeLine({ quantity: 1, unit_price: '114', discount_amount: 0 }, { enabled: true, rate: 14, inclusive: true });
    expect(l.tax_amount.toFixed(2)).toBe('14.00');
    expect(l.line_total.toFixed(2)).toBe('114.00');
  });

  it('adds exclusive VAT', () => {
    const l = computeLine({ quantity: 1, unit_price: '100', discount_amount: '10' }, { enabled: true, rate: 14, inclusive: false });
    expect(l.tax_amount.toFixed(2)).toBe('12.60');
    expect(l.line_total.toFixed(2)).toBe('102.60');
  });

  it('rejects discounts above the line amount', () => {
    expect(() => computeLine({ quantity: 1, unit_price: 50, discount_amount: 60 }, noTax)).toThrow(RangeError);
  });

  it('sums invoice totals exactly', () => {
    const lines = [computeLine({ quantity: 3, unit_price: '0.1', discount_amount: 0 }, noTax), computeLine({ quantity: 1, unit_price: '0.2', discount_amount: 0 }, noTax)];
    expect(invoiceTotals(lines).total.toFixed(2)).toBe('0.50');
  });

  it('allocates with exact remainders', () => {
    const parts = allocate(D('100'), [D(1), D(1), D(1)]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['33.34', '33.33', '33.33']);
    expect(parts.reduce((a, b) => a.plus(b)).toFixed(2)).toBe('100.00');
  });
});
