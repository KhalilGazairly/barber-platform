import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@barber/mobile-core';
import { dicts } from '../lib/strings';
import { DayPeriods, daysValid, fromDays, toDays } from '../components/hours-editor';

const mockCreate = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: () => undefined }),
  router: { back: () => mockBack(), push: jest.fn(), replace: jest.fn() },
}));
jest.mock('../lib/api', () => ({
  api: {
    services: {
      all: () => Promise.resolve([]),
      categories: () => Promise.resolve([{ id: 'cat-1', name_ar: 'شعر', name_en: 'Hair', sort_order: 0 }]),
      create: (...a: unknown[]) => mockCreate(...a),
    },
  },
}));
jest.mock('../lib/session', () => ({ useSession: () => ({ membership: { salon_id: 's1' }, branchId: 'b1', can: () => true }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ServiceForm = require('../app/setup/service/[id]').default;

function renderForm() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider dicts={dicts} initial="ar"><ServiceForm /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { jest.clearAllMocks(); mockParams = { id: 'new' }; });

test('new service: Arabic digits are accepted and the API gets clean values', async () => {
  mockCreate.mockResolvedValue({ id: 'svc-1' });
  await renderForm();
  await fireEvent.changeText(screen.getByTestId('svc-name'), '  قص شعر ');
  await fireEvent.changeText(screen.getByTestId('svc-price'), '١٥٠٫٥');
  await fireEvent.changeText(screen.getByTestId('svc-duration'), '٤٥');
  await fireEvent.press(await screen.findByText('شعر'));
  await fireEvent.press(screen.getByTestId('save'));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
  expect(mockCreate).toHaveBeenCalledWith({
    name_ar: 'قص شعر', default_price: '150.5', default_duration_minutes: 45, is_bookable_online: true,
    name_en: undefined, description: undefined, category_id: 'cat-1',
  });
  await waitFor(() => expect(mockBack).toHaveBeenCalled());
});

test('new service: invalid input is caught before any request', async () => {
  await renderForm();
  await fireEvent.changeText(screen.getByTestId('svc-price'), '12.345');
  await fireEvent.changeText(screen.getByTestId('svc-duration'), '2');
  await fireEvent.press(screen.getByTestId('save'));
  expect(await screen.findByText('اكتب اسم الخدمة')).toBeTruthy();
  expect(screen.getByText('سعر غير صحيح')).toBeTruthy();
  expect(screen.getByText('المدة بين ٥ و ٦٠٠ دقيقة')).toBeTruthy();
  expect(mockCreate).not.toHaveBeenCalled();
});

test('working hours: round trip, Saturday first, and overlapping shifts are rejected', () => {
  const periods = [
    { day_of_week: 0, start_minute: 600, end_minute: 840 },
    { day_of_week: 0, start_minute: 900, end_minute: 1500 }, // ends 1:00 the next morning
    { day_of_week: 6, start_minute: 720, end_minute: 1380 },
  ];
  const days = toDays(periods);
  expect(fromDays(days).map((p) => p.day_of_week)).toEqual([6, 0, 0]);
  expect(daysValid(days)).toBe(true);
  const overlapping: DayPeriods = { 1: [{ start: 600, end: 900 }, { start: 800, end: 1000 }] };
  expect(daysValid(overlapping)).toBe(false);
  expect(daysValid({ 2: [{ start: 600, end: 600 }] })).toBe(false);
});
