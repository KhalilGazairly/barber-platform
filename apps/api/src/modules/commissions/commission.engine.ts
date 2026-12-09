import { Prisma, commission_rules } from '@prisma/client';
import { D, r2 } from '../pos/money';

/**
 * Decision #5 rule priority (BR-M-1):
 *   1. barber + service   2. barber default   3. service default (D10)   4. salon default
 * Only active rules effective on the given local date are considered.
 */
export function pickRule(rules: commission_rules[], staffId: string, serviceId: string | null, date: string): commission_rules | null {
  const effective = rules.filter((r) => {
    if (!r.is_active) return false;
    const from = r.effective_from.toISOString().slice(0, 10);
    const to = r.effective_to?.toISOString().slice(0, 10);
    return from <= date && (!to || to >= date);
  });
  const find = (staff: string | null, service: string | null) =>
    effective.find((r) => r.staff_id === staff && r.service_id === service) ?? null;
  return (
    (serviceId ? find(staffId, serviceId) : null) ??
    find(staffId, null) ??
    (serviceId ? find(null, serviceId) : null) ??
    find(null, null)
  );
}

export interface CommissionLine {
  quantity: Prisma.Decimal;
  line_subtotal: Prisma.Decimal;
  discount_amount: Prisma.Decimal;
  tax_amount: Prisma.Decimal;
  prices_include_tax: boolean;
}

/** Base excludes VAT; "before_discount" ignores the line discount. */
export function commissionFor(rule: Pick<commission_rules, 'calculation_type' | 'calculation_basis' | 'value'>, line: CommissionLine) {
  const gross = rule.calculation_basis === 'before_discount' ? line.line_subtotal : line.line_subtotal.minus(line.discount_amount);
  let base = gross;
  if (line.prices_include_tax && line.tax_amount.greaterThan(0)) {
    const netAfter = line.line_subtotal.minus(line.discount_amount);
    // remove the VAT share proportionally from the chosen gross
    base = netAfter.isZero() ? gross : r2(gross.minus(line.tax_amount.times(gross).dividedBy(netAfter)));
  }
  const amount = rule.calculation_type === 'percentage'
    ? r2(base.times(rule.value).dividedBy(100))
    : r2(D(rule.value).times(line.quantity));
  return { base: r2(base), amount };
}
