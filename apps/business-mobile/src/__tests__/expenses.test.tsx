import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@barber/mobile-core';
import { dicts } from '../lib/strings';

const mockCreate = jest.fn();
const mockVoid = jest.fn();
const mockList = jest.fn();
let mockPerms: string[] = [];

jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useNavigation: () => ({ setOptions: () => undefined }), router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('@barber/mobile-core', () => ({ ...jest.requireActual('@barber/mobile-core'), confirmAction: () => Promise.resolve(true), notify: jest.fn() }));
jest.mock('../lib/api', () => ({
  api: {
    expenses: { list: (...a: unknown[]) => mockList(...a), create: (...a: unknown[]) => mockCreate(...a), void: (...a: unknown[]) => mockVoid(...a) },
    branches: { list: () => Promise.resolve([{ id: 'b1', name: 'الفرع الرئيسي', is_active: true }]) },
    cash: { day: () => Promise.resolve({ closing: { id: 'c1' } }) },
  },
}));
jest.mock('../lib/session', () => ({ useSession: () => ({ membership: { salon_id: 's1' }, branchId: null, can: (p: string) => mockPerms.includes(p) }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Expenses = require('../app/expenses').default;

const row = {
  id: 'e1', branch_id: 'b1', category: 'rent', amount: '5000.00', currency: 'EGP', expense_date: '2026-12-01', payment_method: 'bank_transfer',
  description: 'إيجار ديسمبر', receipt_url: null, recorded_by_name: 'خالد', created_at: '2026-12-01T10:00:00Z', voided_at: null, void_reason: null,
};
const page = { items: [row], meta: { page: 1, page_size: 100, total: 1, summary: { total_amount: '5035.50', by_category: { rent: '5000.00', supplies: '35.50' }, by_method: {} } } };

const wrap = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><I18nProvider dicts={dicts} initial="ar"><Expenses /></I18nProvider></QueryClientProvider>);
};

beforeEach(() => { jest.clearAllMocks(); mockList.mockResolvedValue(page); mockPerms = ['expenses.read', 'expenses.manage', 'expenses.void', 'cash.close']; });

test('shows the period total and category breakdown', async () => {
  await wrap();
  expect((await screen.findByTestId('exp-total')).props.children).toContain('٥٬٠٣٥٫٥');
  expect(screen.getByText('إيجار ديسمبر')).toBeTruthy();
  expect(screen.getByText('أدوات وخامات')).toBeTruthy();
});

test('records a cash expense once across a retry, with clean digits and the only branch', async () => {
  mockCreate.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ id: 'e2' });
  await wrap();
  await fireEvent.press(await screen.findByTestId('exp-add'));
  await fireEvent.press(screen.getByTestId('exp-cat-utilities'));
  await fireEvent.changeText(screen.getByTestId('exp-amount'), '٣٥٠٫٥');
  await fireEvent.changeText(screen.getByTestId('exp-note'), 'فاتورة الكهرباء');
  // the day is already closed: warn before saving a cash expense into it
  expect(await screen.findByTestId('exp-closed')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('exp-save'));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
  expect(await screen.findByTestId('exp-error')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('exp-save'));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
  const [a, b] = mockCreate.mock.calls.map((c) => c[0]);
  expect(a).toMatchObject({ category: 'utilities', amount: '350.5', payment_method: 'cash', branch_id: 'b1', description: 'فاتورة الكهرباء' });
  expect(b.idempotency_key).toBe(a.idempotency_key);
  await waitFor(() => expect(screen.queryByTestId('exp-amount')).toBeNull());
});

test('refuses a zero amount before any request', async () => {
  await wrap();
  await fireEvent.press(await screen.findByTestId('exp-add'));
  await fireEvent.changeText(screen.getByTestId('exp-amount'), '0');
  await fireEvent.press(screen.getByTestId('exp-save'));
  expect(await screen.findByText(/أكبر من صفر/)).toBeTruthy();
  expect(mockCreate).not.toHaveBeenCalled();
});

test('voids with a reason; the front desk can record but not void', async () => {
  mockVoid.mockResolvedValue({ ...row, voided_at: '2026-12-02T00:00:00Z' });
  const { unmount } = await wrap();
  await fireEvent.press(await screen.findByTestId('exp-void-e1'));
  await fireEvent.changeText(screen.getByTestId('exp-void-reason'), 'مكرر');
  await fireEvent.press(screen.getByTestId('exp-void-confirm'));
  await waitFor(() => expect(mockVoid).toHaveBeenCalledWith('e1', 'مكرر'));
  unmount();

  mockPerms = ['expenses.manage', 'cash.close'];
  await wrap();
  expect(await screen.findByText(/التي سجّلتها أنت/)).toBeTruthy();
  expect(screen.getByTestId('exp-add')).toBeTruthy();
  expect(screen.queryByTestId('exp-void-e1')).toBeNull();
  expect(screen.queryByTestId('exp-show-voided')).toBeNull();
});
