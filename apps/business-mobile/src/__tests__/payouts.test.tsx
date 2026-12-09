import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@barber/mobile-core';
import { dicts } from '../lib/strings';
import { period } from '../lib/periods';

const mockPay = jest.fn();
let mockPerms: string[] = [];

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'st-1' }),
  useNavigation: () => ({ setOptions: () => undefined }),
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
}));
jest.mock('@barber/mobile-core', () => ({
  ...jest.requireActual('@barber/mobile-core'),
  confirmAction: () => Promise.resolve(true),
  notify: jest.fn(),
}));
jest.mock('../lib/api', () => ({
  api: {
    salon: { current: () => Promise.resolve({ my_staff_id: null }) },
    commissions: {
      staff: () => Promise.resolve({
        staff: { id: 'st-1', display_name: 'أحمد' }, period: { from: '2026-12-01', to: '2026-12-09' },
        totals: { earned: '60.00', reversed: '0.00', net: '60.00', paid_out: '0.00', unpaid: '60.00' },
        transactions: [{ id: 'tx-1', type: 'earning', amount: '60.00', base_amount: '150.00', rate_value: '40', calculation_type: 'percentage', earned_at: '2026-12-05T10:00:00Z', invoice_id: 'i1', invoice_number: 'INV-1', description_ar: 'قص', description_en: 'Cut', payout_id: null }],
      }),
      payouts: () => Promise.resolve([]),
      pay: (...a: unknown[]) => mockPay(...a),
    },
  },
}));
jest.mock('../lib/session', () => ({ useSession: () => ({ membership: { salon_id: 's1' }, branchId: 'b1', can: (p: string) => mockPerms.includes(p) }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const StaffPayout = require('../app/payouts/[id]').default;

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider dicts={dicts} initial="ar"><StaffPayout /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { jest.clearAllMocks(); mockPerms = ['commissions.read', 'commissions.payout']; });

test('period ranges are Cairo business dates', () => {
  const now = new Date('2026-03-01T23:30:00Z'); // already 2 March in Cairo
  expect(period('this_month', now)).toEqual({ from: '2026-03-01', to: '2026-03-02' });
  expect(period('last_month', now)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  expect(period('last_7', now)).toEqual({ from: '2026-02-24', to: '2026-03-02' });
  expect(period('last_month', new Date('2026-01-15T10:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
});

test('a failed payout is retried with the same idempotency key; a new one after success', async () => {
  mockPay.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ id: 'po-1' }).mockResolvedValue({ id: 'po-2' });
  await renderIt();
  const btn = await screen.findByTestId('po-pay');
  await fireEvent.press(btn);
  await waitFor(() => expect(mockPay).toHaveBeenCalledTimes(1));
  await fireEvent.press(screen.getByTestId('po-pay'));
  await waitFor(() => expect(mockPay).toHaveBeenCalledTimes(2));
  const [first, second] = mockPay.mock.calls.map((c) => c[0]);
  expect(second.idempotency_key).toBe(first.idempotency_key);
  expect(first).toMatchObject({ staff_id: 'st-1', method: 'cash' });
  await fireEvent.press(screen.getByTestId('po-pay'));
  await waitFor(() => expect(mockPay).toHaveBeenCalledTimes(3));
  expect(mockPay.mock.calls[2][0].idempotency_key).not.toBe(first.idempotency_key);
});

test('a barber viewing their own ledger gets no pay button', async () => {
  mockPerms = ['commissions.read_own'];
  await renderIt();
  expect(await screen.findByText('INV-1 · ٥ ديسمبر', { exact: false })).toBeTruthy();
  expect(screen.queryByTestId('po-pay')).toBeNull();
});
