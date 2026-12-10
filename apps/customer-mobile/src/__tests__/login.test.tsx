import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@barber/api-client';
import { I18nProvider } from '@barber/mobile-core';
import { dicts } from '../lib/strings';

const mockSendOtp = jest.fn();
const mockVerifyOtp = jest.fn();
const mockReplace = jest.fn();
const mockMarkSignedIn = jest.fn();

jest.mock('expo-router', () => ({ router: { replace: (...a: unknown[]) => mockReplace(...a), push: jest.fn() } }));
jest.mock('../lib/api', () => ({ api: { auth: { sendOtp: (...a: unknown[]) => mockSendOtp(...a), verifyOtp: (...a: unknown[]) => mockVerifyOtp(...a) } } }));
jest.mock('../lib/push', () => ({ registerForPush: jest.fn().mockResolvedValue(false) }));
jest.mock('../lib/session', () => ({ useSession: () => ({ salonName: 'Salon A', markSignedIn: mockMarkSignedIn }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Login = require('../app/login').default;

async function renderLogin() {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <I18nProvider dicts={dicts} initial="en"><Login /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => jest.clearAllMocks());

test('normalises the phone, sends the code and signs in', async () => {
  mockSendOtp.mockResolvedValue({ sent: true });
  mockVerifyOtp.mockResolvedValue({ customer: {}, tokens: {}, is_new: false });
  await renderLogin();
  expect(screen.getByTestId('send')).toBeDisabled();
  await fireEvent.changeText(screen.getByTestId('phone'), '01012345678');
  await fireEvent.press(screen.getByTestId('send'));
  await waitFor(() => expect(mockSendOtp).toHaveBeenCalledWith('+201012345678'));
  await fireEvent.changeText(await screen.findByTestId('code'), '123456');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)'));
  expect(mockVerifyOtp).toHaveBeenCalledWith('+201012345678', '123456', undefined);
  expect(mockMarkSignedIn).toHaveBeenCalled();
});

test('asks a new customer for their name and verifies the same code again', async () => {
  mockSendOtp.mockResolvedValue({ sent: true });
  mockVerifyOtp
    .mockRejectedValueOnce(new ApiError(422, 'NAME_REQUIRED', 'name required'))
    .mockResolvedValueOnce({ customer: {}, tokens: {}, is_new: true });
  await renderLogin();
  await fireEvent.changeText(screen.getByTestId('phone'), '01012345678');
  await fireEvent.press(screen.getByTestId('send'));
  await fireEvent.changeText(await screen.findByTestId('code'), '123456');
  await fireEvent.press(screen.getByTestId('verify'));
  expect(await screen.findByTestId('name')).toBeTruthy();
  expect(screen.getByText(dicts.en['login.nameNeeded'])).toBeTruthy();
  expect(screen.getByTestId('verify')).toBeDisabled();
  await fireEvent.changeText(screen.getByTestId('name'), ' Omar Hassan ');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)'));
  expect(mockVerifyOtp).toHaveBeenLastCalledWith('+201012345678', '123456', 'Omar Hassan');
  expect(mockSendOtp).toHaveBeenCalledTimes(1); // no second SMS needed
});

test('on a trial server shows the code the API returned and fills it in', async () => {
  mockSendOtp.mockResolvedValue({ sent: true, demo_code: '482915' });
  mockVerifyOtp.mockResolvedValue({ customer: {}, tokens: {}, is_new: false });
  await renderLogin();
  await fireEvent.changeText(screen.getByTestId('phone'), '01012345678');
  await fireEvent.press(screen.getByTestId('send'));
  expect(await screen.findByTestId('demo-code')).toBeTruthy();
  expect(screen.getByTestId('code').props.value).toBe('482915');
  await fireEvent.press(screen.getByTestId('verify'));
  await waitFor(() => expect(mockVerifyOtp).toHaveBeenCalledWith('+201012345678', '482915', undefined));
});
