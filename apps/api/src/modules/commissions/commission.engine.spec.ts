import { Prisma, commission_rules } from '@prisma/client';
import { commissionFor, pickRule } from './commission.engine';

const D = (v: string | number) => new Prisma.Decimal(v);
let n = 0;
const rule = (p: Partial<commission_rules>): commission_rules => ({
  id: `r${++n}`, salon_id: 's', staff_id: null, service_id: null, calculation_type: 'percentage', calculation_basis: 'after_discount',
  value: D(10), effective_from: new Date('2026-01-01'), effective_to: null, is_active: true, created_by_user_id: null,
  created_at: new Date(), updated_at: new Date(), ...p,
});

describe('commission engine', () => {
  const salon = rule({ value: D(10) });
  const service = rule({ service_id: 'svc', value: D(20) });
  const barber = rule({ staff_id: 'b1', value: D(30) });
  const barberService = rule({ staff_id: 'b1', service_id: 'svc', value: D(40) });
  const all = [salon, service, barber, barberService];

  it('applies the priority order', () => {
    expect(pickRule(all, 'b1', 'svc', '2026-06-01')).toBe(barberService);
    expect(pickRule(all, 'b1', 'other', '2026-06-01')).toBe(barber);
    expect(pickRule(all, 'b2', 'svc', '2026-06-01')).toBe(service);
    expect(pickRule(all, 'b2', 'other', '2026-06-01')).toBe(salon);
    expect(pickRule([], 'b2', 'other', '2026-06-01')).toBeNull();
  });

  it('respects effective dates and inactive rules', () => {
    const old = rule({ staff_id: 'b3', effective_from: new Date('2025-01-01'), effective_to: new Date('2025-12-31'), value: D(50) });
    const off = rule({ staff_id: 'b3', is_active: false, value: D(60) });
    expect(pickRule([...all, old, off], 'b3', 'x', '2025-06-01')).toBe(old);
    expect(pickRule([...all, old, off], 'b3', 'x', '2026-06-01')).toBe(salon);
  });

  const line = { quantity: D(1), line_subtotal: D(200), discount_amount: D(50), tax_amount: D(0), prices_include_tax: true };

  it('computes percentage before/after discount', () => {
    expect(commissionFor({ calculation_type: 'percentage', calculation_basis: 'after_discount', value: D(10) }, line).amount.toFixed(2)).toBe('15.00');
    expect(commissionFor({ calculation_type: 'percentage', calculation_basis: 'before_discount', value: D(10) }, line).amount.toFixed(2)).toBe('20.00');
  });

  it('computes fixed amounts per quantity', () => {
    expect(commissionFor({ calculation_type: 'fixed', calculation_basis: 'after_discount', value: D(25) }, { ...line, quantity: D(2) }).amount.toFixed(2)).toBe('50.00');
  });

  it('excludes inclusive VAT from the base', () => {
    const taxed = { quantity: D(1), line_subtotal: D(114), discount_amount: D(0), tax_amount: D(14), prices_include_tax: true };
    const r = commissionFor({ calculation_type: 'percentage', calculation_basis: 'after_discount', value: D(10) }, taxed);
    expect(r.base.toFixed(2)).toBe('100.00');
    expect(r.amount.toFixed(2)).toBe('10.00');
  });
});
