import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SalonAdminRow } from '@barber/api-client';
import { I18nProvider } from '../lib/i18n';

const salons = vi.fn();
const setSalonStatus = vi.fn();
const recordPayment = vi.fn();
vi.mock('../lib/api', () => ({
  api: { platform: { salons: (...a: unknown[]) => salons(...a), setSalonStatus: (...a: unknown[]) => setSalonStatus(...a), recordPayment: (...a: unknown[]) => recordPayment(...a) } },
  apiContext: { setLang: () => undefined, onExpired: () => undefined },
}));
const { SalonsPage } = await import('./Salons');

const row = (o: Partial<SalonAdminRow> = {}): SalonAdminRow => ({
  id: '11111111-1111-4111-8111-111111111111', name: 'Salon A', slug: 'salon-a', status: 'active', created_at: '2026-12-01T10:00:00Z', suspension_reason: null,
  owner: { id: 'u', full_name: 'Owner A', phone_normalized: '+201000000001' }, branch_count: 1, staff_count: 3,
  subscription: { id: 's', salon_id: 'x', plan_id: 'p', status: 'trial', current_period_start: '2026-12-01T10:00:00Z', current_period_end: '2026-12-15T10:00:00Z', trial_ends_at: '2026-12-15T10:00:00Z', cancel_at_period_end: false, created_at: '2026-12-01T10:00:00Z', plan_snapshot: { code: 'basic', name_ar: 'أساسية', name_en: 'Basic', price_monthly: '499.00' } },
  ...o,
});

function renderPage() {
  localStorage.setItem('barber.admin.lang', 'en');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><I18nProvider><SalonsPage /></I18nProvider></QueryClientProvider>);
}

beforeEach(() => { vi.clearAllMocks(); salons.mockResolvedValue({ items: [row()], meta: { total: 1, page: 1, page_size: 20 } }); });

describe('SalonsPage', () => {
  it('lists salons with owner, plan and status', async () => {
    renderPage();
    expect(await screen.findByText('Salon A')).toBeTruthy();
    expect(screen.getByText('Owner A')).toBeTruthy();
    expect(screen.getByText(/Basic/)).toBeTruthy();
    expect(salons).toHaveBeenCalledWith({ search: undefined, status: undefined, page: 1, page_size: 20 });
  });

  it('requires a reason to suspend and sends it', async () => {
    setSalonStatus.mockResolvedValue({});
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(dialog).getByRole('textbox'), 'Unpaid invoice');
    await userEvent.click(confirm);
    await waitFor(() => expect(setSalonStatus).toHaveBeenCalledWith(row().id, { status: 'suspended', reason: 'Unpaid invoice' }));
  });

  it('records a subscription payment prefilled with the plan price', async () => {
    recordPayment.mockResolvedValue({});
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = screen.getByRole('dialog');
    expect((within(dialog).getByLabelText('Amount') as HTMLInputElement).value).toBe('499.00');
    const months = within(dialog).getByLabelText('Months');
    await userEvent.clear(months);
    await userEvent.type(months, '3');
    await userEvent.type(within(dialog).getByLabelText('Reference'), 'TRX-77');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(recordPayment).toHaveBeenCalledWith({ salon_id: row().id, amount: '499.00', method: 'bank_transfer', months: 3, reference: 'TRX-77', notes: undefined }));
  });
});
