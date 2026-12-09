import { createBusinessClient } from '@barber/api-client';
import { SecureTokenStore } from '@barber/mobile-core';

/** API base URL, e.g. https://api.example.com/api/v1 (set EXPO_PUBLIC_API_URL per build profile). */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000/api/v1';
export const API_ORIGIN = API_URL.replace(/\/api\/v1\/?$/, '');

let currentSalon: string | null = null;
let currentLang: 'ar' | 'en' = 'ar';
let expiredHandler: (() => void) | null = null;

export const tokens = new SecureTokenStore('barber.business.tokens');

/** The salon id is a selection, not a trust boundary: the API checks membership on every request. */
export const api = createBusinessClient({
  baseUrl: API_URL,
  tokens,
  salonId: () => currentSalon,
  language: () => currentLang,
  onSessionExpired: () => expiredHandler?.(),
});

export const apiContext = {
  setSalon: (id: string | null) => { currentSalon = id; },
  setLang: (l: 'ar' | 'en') => { currentLang = l; },
  onExpired: (fn: () => void) => { expiredHandler = fn; },
};
