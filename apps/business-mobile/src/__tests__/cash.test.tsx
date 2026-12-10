import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@barber/mobile-core';
import { dicts } from '../lib/strings';
import { RefundPanel } from '../components/refund-panel';

const mockClose = jest.fn();
const mockRefund = jest.fn();
let mockHistory: unknown[] = [];

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useNavigation: () => ({ setOptions: () => undefined }), router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@barber/mobile-core', () => ({ ...jest.requireActual('@barber/mobile-core'), confirmAction: () => Promise.resolve(true), notify: jest.fn() }));
jest.mock('../lib/api', () => ({
  api: {
    cash: {
      day: () => Promise.resolve({
        branch_id: 'b1', business_date: '2026-12-10', opening_float: '100.00', cash_in: '150.00', cash_refunds: '50.00', cash_expenses: '20.00', cash_payouts: '60.00',
        expected_cash: '120.00', collected: { cash: '150.00', card: '80.00' }, refunds: { cash: '50.00' }, sales: { invoices: 2, total: '230.00' },
        open_invoices: { count: 1, balance_due: '40.00' }, drafts: 0, closing: null, changed_since_close: false,
      }),
      list: () => Promise.resolve(mockHistory),
      close: (...a: unknown[]) => mockClose(...a),
    },
    pos: { refund: (...a: unknown[]) => mockRefund(...a) },
  },
}));
jest.mock('../lib/session', () => ({ useSession: () => ({ membership: { salon_id: 's1' }, branchId: 'b1', can: () => true }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const CashClose = require('../app/cash').default;

const wrap = (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><I18nProvider dicts={dicts} initial="ar">{ui}</I18nProvider></QueryClientProvider>);
};

beforeEach(() => { jest.clearAllMocks(); mockHistory = [{ id: 'c0', business_date: '2026-12-09', counted_cash: '100', deposited: '0', difference: '0', voided_at: null }]; });

test('day close shows the expected cash, the live shortfall, and sends Arabic digits as clean amounts', async () => {
  mockClose.mockResolvedValue({ id: 'c1' });
  await wrap(<CashClose />);
  expect((await screen.findByTestId('cash-expected')).props.children).toContain('١٢٠');
  expect(screen.getByText(/فاتورة غير مدفوعة بالكامل/)).toBeTruthy();
  expect(screen.queryByTestId('cash-opening')).toBeNull(); // not the first closing
  await fireEvent.changeText(screen.getByTestId('cash-counted'), '١١٥');
  expect(screen.getByText(/عجز/)).toBeTruthy();
  await fireEvent.changeText(screen.getByTestId('cash-keep'), '50');
  await fireEvent.press(screen.getByTestId('cash-close'));
  await waitFor(() => expect(mockClose).toHaveBeenCalledTimes(1));
  expect(mockClose.mock.calls[0][0]).toMatchObject({ branch_id: 'b1', counted_cash: '115', float_kept: '50' });
  expect(mockClose.mock.calls[0][0].opening_float).toBeUndefined();
});

test('day close refuses a float larger than the count before any request', async () => {
  await wrap(<CashClose />);
  await fireEvent.changeText(await screen.findByTestId('cash-counted'), '10');
  await fireEvent.changeText(screen.getByTestId('cash-keep'), '20');
  await fireEvent.press(screen.getByTestId('cash-close'));
  expect(await screen.findByText(/المتروك لا يزيد/)).toBeTruthy();
  expect(mockClose).not.toHaveBeenCalled();
});

const invoice = {
  id: 'inv1', status: 'paid', refundable: '150.00', amount_refunded: '0.00', refunds: [],
  payments: [{ id: 'p1', method: 'card', amount: '150.00', reference: null, received_at: '2026-12-10T10:00:00Z' }],
} as never;

test('refund keeps its idempotency key across a failed attempt and defaults to the payment method', async () => {
  mockRefund.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ refund: {}, invoice: { ...(invoice as object), refundable: '100.00' } });
  const done = jest.fn();
  await wrap(<RefundPanel inv={invoice} canRefund onDone={done} />);
  await fireEvent.press(screen.getByTestId('refund-open'));
  await fireEvent.changeText(screen.getByTestId('refund-amount'), '٥٠');
  await fireEvent.changeText(screen.getByTestId('refund-reason'), 'غير راضٍ');
  await fireEvent.press(screen.getByTestId('refund-submit'));
  await waitFor(() => expect(mockRefund).toHaveBeenCalledTimes(1));
  await fireEvent.press(screen.getByTestId('refund-submit'));
  await waitFor(() => expect(done).toHaveBeenCalled());
  const [a, b] = mockRefund.mock.calls.map((c) => c[1]);
  expect(a).toMatchObject({ amount: '50', method: 'card', reason: 'غير راضٍ' });
  expect(b.idempotency_key).toBe(a.idempotency_key);
});

test('refund over the refundable balance is blocked', async () => {
  await wrap(<RefundPanel inv={invoice} canRefund onDone={jest.fn()} />);
  await fireEvent.press(screen.getByTestId('refund-open'));
  await fireEvent.changeText(screen.getByTestId('refund-amount'), '200');
  await fireEvent.changeText(screen.getByTestId('refund-reason'), 'too much');
  await fireEvent.press(screen.getByTestId('refund-submit'));
  expect(await screen.findByText(/اكتب مبلغاً صحيحاً/)).toBeTruthy();
  expect(mockRefund).not.toHaveBeenCalled();
});
