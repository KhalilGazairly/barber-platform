import { Alert } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, Invoice } from '@barber/api-client';
import { I18nProvider } from '@barber/mobile-core';
import { dicts } from '../lib/strings';

const mockGet = jest.fn();
const mockPay = jest.fn();
let mockPermissions: string[] = [];

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'inv-1' }) }));
jest.mock('../lib/api', () => ({ api: { pos: { get: (...a: unknown[]) => mockGet(...a), pay: (...a: unknown[]) => mockPay(...a) } } }));
jest.mock('../lib/session', () => ({ useSession: () => ({ can: (p: string) => mockPermissions.includes(p) }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const InvoiceScreen = require('../app/invoice/[id]').default;

const invoice = (o: Partial<Invoice> = {}): Invoice => ({
  id: 'inv-1', invoice_number: 'INV-000001', status: 'issued', branch_id: 'b', customer_id: null, appointment_id: null,
  subtotal: '200.00', discount_total: '0.00', tax_total: '0.00', total: '200.00', amount_paid: '0.00', amount_refunded: '0.00',
  balance_due: '200.00', refundable: '0.00', items: [], payments: [], refunds: [], customer: null, created_at: '2026-12-09T10:00:00Z', issued_at: '2026-12-09T10:00:00Z',
  ...o,
});

async function renderScreen() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider dicts={dicts} initial="en"><InvoiceScreen /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { jest.clearAllMocks(); jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); });

test('split payment: retries reuse the idempotency key, a successful payment rotates it', async () => {
  mockPermissions = ['pos.manage'];
  mockGet.mockResolvedValue(invoice());
  mockPay
    .mockRejectedValueOnce(ApiError.network(new Error('timeout')))
    .mockResolvedValueOnce({ payment: {}, replayed: false, invoice: invoice({ status: 'partially_paid', amount_paid: '120.00', balance_due: '80.00' }) })
    .mockResolvedValueOnce({ payment: {}, replayed: false, invoice: invoice({ status: 'paid', amount_paid: '200.00', balance_due: '0.00' }) });

  await renderScreen();
  const amount = await screen.findByTestId('amount');
  expect(amount.props.value).toBe('200.00'); // defaults to the balance due
  await fireEvent.changeText(amount, '120');
  await fireEvent.press(screen.getByTestId('pay'));
  await waitFor(() => expect(mockPay).toHaveBeenCalledTimes(1));
  await fireEvent.press(screen.getByTestId('pay')); // retry after the network error
  await waitFor(() => expect(mockPay).toHaveBeenCalledTimes(2));
  const [first, second] = mockPay.mock.calls.map((c) => c[1]);
  expect(second.idempotency_key).toBe(first.idempotency_key);
  expect(second).toMatchObject({ method: 'cash', amount: '120' });

  await waitFor(() => expect(screen.getByTestId('amount').props.value).toBe('80.00'));
  await fireEvent.press(screen.getByText('Card'));
  await fireEvent.press(screen.getByTestId('pay'));
  await waitFor(() => expect(mockPay).toHaveBeenCalledTimes(3));
  const third = mockPay.mock.calls[2][1];
  expect(third).toMatchObject({ method: 'card', amount: '80.00' });
  expect(third.idempotency_key).not.toBe(first.idempotency_key);
  await waitFor(() => expect(screen.queryByTestId('pay')).toBeNull()); // fully paid
});

test('payment controls are hidden without pos.manage', async () => {
  mockPermissions = [];
  mockGet.mockResolvedValue(invoice());
  await renderScreen();
  await screen.findByText('INV-000001');
  expect(screen.queryByTestId('pay')).toBeNull();
});

test('cannot pay more than the balance due', async () => {
  mockPermissions = ['pos.manage'];
  mockGet.mockResolvedValue(invoice());
  await renderScreen();
  await fireEvent.changeText(await screen.findByTestId('amount'), '250');
  expect(screen.getByTestId('pay')).toBeDisabled();
});
