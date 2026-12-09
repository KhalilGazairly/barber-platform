import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { TokenPair, TokenStore } from '@barber/api-client';

const isWeb = Platform.OS === 'web';

/**
 * Tokens live in the OS keychain/keystore, never in AsyncStorage.
 * On web (development preview only) there is no secure storage, so tokens are
 * kept in memory and a reload signs the user out.
 */
export class SecureTokenStore implements TokenStore {
  private cache: TokenPair | null | undefined;
  constructor(private readonly key: string) {}
  async get() {
    if (this.cache !== undefined) return this.cache;
    const raw = isWeb ? null : await SecureStore.getItemAsync(this.key);
    this.cache = raw ? (JSON.parse(raw) as TokenPair) : null;
    return this.cache;
  }
  async set(t: TokenPair | null) {
    this.cache = t;
    if (isWeb) return;
    if (t) await SecureStore.setItemAsync(this.key, JSON.stringify(t));
    else await SecureStore.deleteItemAsync(this.key);
  }
}

/** Non-secret preferences (language, selected salon/branch). */
export const prefs = {
  async get(k: string): Promise<string | null> {
    return isWeb ? globalThis.localStorage?.getItem(k) ?? null : SecureStore.getItemAsync(k);
  },
  async set(k: string, v: string | null): Promise<void> {
    if (isWeb) { if (v === null) globalThis.localStorage?.removeItem(k); else globalThis.localStorage?.setItem(k, v); return; }
    if (v === null) await SecureStore.deleteItemAsync(k);
    else await SecureStore.setItemAsync(k, v);
  },
};
