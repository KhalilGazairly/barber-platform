import { createBusinessClient, TokenPair, TokenStore } from '@barber/api-client';

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1';

/**
 * The access token stays in memory. The refresh token is kept in sessionStorage so a
 * reload doesn't sign the admin out; it disappears when the tab closes. Serve the
 * dashboard with a strict CSP (see DEPLOYMENT.md) since any XSS could read it.
 */
class SessionTokenStore implements TokenStore {
  private pair: TokenPair | null = null;
  private static KEY = 'barber.admin.refresh';
  get(): TokenPair | null {
    if (this.pair) return this.pair;
    const refresh = sessionStorage.getItem(SessionTokenStore.KEY);
    // A placeholder access token: the first request gets 401 and the client refreshes.
    return refresh ? { access_token: 'stale', refresh_token: refresh, token_type: 'Bearer', expires_in: 0 } : null;
  }
  set(t: TokenPair | null) {
    this.pair = t;
    if (t) sessionStorage.setItem(SessionTokenStore.KEY, t.refresh_token);
    else sessionStorage.removeItem(SessionTokenStore.KEY);
  }
}

let lang: 'ar' | 'en' = 'ar';
let onExpired: () => void = () => undefined;

export const api = createBusinessClient({
  baseUrl: API_URL,
  tokens: new SessionTokenStore(),
  language: () => lang,
  onSessionExpired: () => onExpired(),
});

export const apiContext = {
  setLang: (l: 'ar' | 'en') => { lang = l; },
  onExpired: (fn: () => void) => { onExpired = fn; },
};
