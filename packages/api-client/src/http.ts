import type { ApiErrorBody, PaginationMeta } from '@barber/shared-types';

export interface TokenPair { access_token: string; refresh_token: string; token_type: 'Bearer'; expires_in: number }

/** Where a client keeps its tokens (SecureStore on mobile, memory/sessionStorage on web). */
export interface TokenStore {
  get(): Promise<TokenPair | null> | TokenPair | null;
  set(tokens: TokenPair | null): Promise<void> | void;
}

export class MemoryTokenStore implements TokenStore {
  private tokens: TokenPair | null = null;
  get() { return this.tokens; }
  set(t: TokenPair | null) { this.tokens = t; }
}

/** Typed API error with the server's stable code (see ERROR_CODES). */
/** A browser Blob/File, or a React Native local file reference. */
export type UploadFile = Blob | { uri: string; name: string; type: string };

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly details?: unknown, public readonly requestId?: string) {
    super(message);
    this.name = 'ApiError';
  }
  static network(cause: unknown) {
    return new ApiError(0, 'NETWORK_ERROR', cause instanceof Error ? cause.message : 'Network error');
  }
}

export interface Page<T> { items: T[]; meta: PaginationMeta }

export type Query = Record<string, string | number | boolean | string[] | undefined | null>;

export interface HttpOptions {
  baseUrl: string;
  tokens: TokenStore;
  /** Refreshes the session; must return new tokens or null when the session is gone. */
  refresh?: (refreshToken: string) => Promise<TokenPair | null>;
  salonId?: () => string | null | undefined;
  language?: () => string | undefined;
  onSessionExpired?: () => void;
  fetchImpl?: typeof fetch;
}

export function toQueryString(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    p.append(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/**
 * Minimal fetch wrapper: JSON envelope unwrapping ({data, meta} / {error}),
 * bearer token, X-Salon-Id, and one transparent refresh-and-retry on 401.
 * Concurrent 401s share a single refresh (refresh tokens rotate and reuse is detected server-side).
 */
export class Http {
  private refreshing: Promise<TokenPair | null> | null = null;
  constructor(private readonly o: HttpOptions) {}

  /** Called as a plain function: browsers throw "Illegal invocation" if window.fetch runs with another `this`. */
  private fetch(input: string, init: RequestInit): Promise<Response> {
    const f = this.o.fetchImpl ?? globalThis.fetch;
    return f(input, init);
  }

  private async doRefresh(): Promise<TokenPair | null> {
    if (!this.o.refresh) return null;
    if (!this.refreshing) {
      this.refreshing = (async () => {
        const current = await this.o.tokens.get();
        if (!current) return null;
        try {
          const next = await this.o.refresh!(current.refresh_token);
          await this.o.tokens.set(next);
          return next;
        } catch {
          await this.o.tokens.set(null);
          return null;
        }
      })().finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  async raw<T>(method: string, path: string, opts: { body?: unknown; form?: FormData; query?: Query; auth?: boolean; salon?: boolean } = {}): Promise<{ data: T; meta?: PaginationMeta }> {
    const send = async (token?: string) => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      // multipart: the runtime sets Content-Type with the boundary itself
      if (opts.body !== undefined && !opts.form) headers['Content-Type'] = 'application/json';
      if (token) headers.Authorization = `Bearer ${token}`;
      const salon = opts.salon === false ? undefined : this.o.salonId?.();
      if (salon) headers['X-Salon-Id'] = salon;
      const lang = this.o.language?.();
      if (lang) headers['Accept-Language'] = lang;
      try {
        return await this.fetch(`${this.o.baseUrl}${path}${toQueryString(opts.query)}`, {
          method, headers, body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
        });
      } catch (e) {
        throw ApiError.network(e);
      }
    };
    const auth = opts.auth !== false;
    let token = auth ? (await this.o.tokens.get())?.access_token : undefined;
    let res = await send(token);
    if (res.status === 401 && auth && token) {
      const next = await this.doRefresh();
      if (!next) {
        this.o.onSessionExpired?.();
      } else {
        token = next.access_token;
        res = await send(token);
      }
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const err = (json as ApiErrorBody).error;
      throw new ApiError(res.status, err?.code ?? 'HTTP_ERROR', err?.message ?? res.statusText, err?.details, err?.request_id);
    }
    return json as { data: T; meta?: PaginationMeta };
  }

  async get<T>(path: string, query?: Query, opts: { auth?: boolean; salon?: boolean } = {}) { return (await this.raw<T>('GET', path, { query, ...opts })).data; }
  async page<T>(path: string, query?: Query, opts: { auth?: boolean; salon?: boolean } = {}): Promise<Page<T>> {
    const r = await this.raw<T[]>('GET', path, { query, ...opts });
    return { items: r.data, meta: r.meta! };
  }
  async post<T>(path: string, body: unknown = {}, opts: { auth?: boolean; salon?: boolean } = {}) { return (await this.raw<T>('POST', path, { body, ...opts })).data; }
  async put<T>(path: string, body: unknown = {}) { return (await this.raw<T>('PUT', path, { body })).data; }
  async patch<T>(path: string, body: unknown = {}, opts: { auth?: boolean; salon?: boolean } = {}) { return (await this.raw<T>('PATCH', path, { body, ...opts })).data; }
  async del<T>(path: string) { return (await this.raw<T>('DELETE', path)).data; }
  /** PUT one file as multipart field `file`. */
  async upload<T>(path: string, file: UploadFile) {
    const form = new FormData();
    if (typeof Blob !== 'undefined' && file instanceof Blob) form.append('file', file, (file as File).name ?? 'image');
    // React Native's FormData takes { uri, name, type } for a local file
    else form.append('file', file as unknown as Blob);
    return (await this.raw<T>('PUT', path, { form })).data;
  }
}
