import { Prisma } from '@prisma/client';

export const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
export const ZERO = D(0);
/** Round half-up to piasters (2 dp). All money arithmetic happens on the server (BR-P-10). */
export const r2 = (v: Prisma.Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
export const sum = (xs: Prisma.Decimal[]) => xs.reduce((a, b) => a.plus(b), ZERO);
export const minD = (a: Prisma.Decimal, b: Prisma.Decimal) => (a.lessThan(b) ? a : b);

export interface LineInput {
  quantity: Prisma.Decimal.Value;
  unit_price: Prisma.Decimal.Value;
  discount_amount: Prisma.Decimal.Value;
}

export interface LineAmounts {
  line_subtotal: Prisma.Decimal;
  discount_amount: Prisma.Decimal;
  tax_amount: Prisma.Decimal;
  line_total: Prisma.Decimal;
}

/**
 * Line amounts. With tax-inclusive prices (Egypt default) the total is unchanged and
 * the tax portion is extracted; with exclusive prices tax is added on top.
 */
export function computeLine(l: LineInput, tax: { enabled: boolean; rate: Prisma.Decimal.Value; inclusive: boolean }): LineAmounts {
  const subtotal = r2(D(l.quantity).times(l.unit_price));
  const discount = r2(D(l.discount_amount));
  if (discount.greaterThan(subtotal)) throw new RangeError('Discount exceeds line amount');
  const net = subtotal.minus(discount);
  const rate = tax.enabled ? D(tax.rate) : ZERO;
  if (rate.isZero()) return { line_subtotal: subtotal, discount_amount: discount, tax_amount: ZERO, line_total: net };
  if (tax.inclusive) {
    const t = r2(net.times(rate).dividedBy(rate.plus(100)));
    return { line_subtotal: subtotal, discount_amount: discount, tax_amount: t, line_total: net };
  }
  const t = r2(net.times(rate).dividedBy(100));
  return { line_subtotal: subtotal, discount_amount: discount, tax_amount: t, line_total: net.plus(t) };
}

export function invoiceTotals(lines: LineAmounts[]) {
  return {
    subtotal: sum(lines.map((l) => l.line_subtotal)),
    discount_total: sum(lines.map((l) => l.discount_amount)),
    tax_total: sum(lines.map((l) => l.tax_amount)),
    total: sum(lines.map((l) => l.line_total)),
  };
}

/**
 * Splits `amount` across parts proportionally to `weights`, rounding to 2 dp and
 * assigning the rounding remainder to the largest part so the parts add up exactly.
 */
export function allocate(amount: Prisma.Decimal, weights: Prisma.Decimal[]): Prisma.Decimal[] {
  const total = sum(weights);
  if (total.isZero()) return weights.map(() => ZERO);
  const parts = weights.map((w) => r2(amount.times(w).dividedBy(total)));
  const diff = amount.minus(sum(parts));
  if (!diff.isZero()) {
    let idx = 0;
    weights.forEach((w, i) => { if (w.greaterThan(weights[idx])) idx = i; });
    parts[idx] = parts[idx].plus(diff);
  }
  return parts;
}
