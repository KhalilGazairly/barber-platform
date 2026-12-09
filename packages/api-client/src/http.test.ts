import { ApiError, Http, MemoryTokenStore, TokenPair, toQueryString } from './http';

const pair = (n: number): TokenPair => ({ access_token: `a${n}`, refresh_token: `r${n}-xxxxxxxxxxxxxxxxxxxx`, token_type: 'Bearer', expires_in: 900 });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('Http', () => {
  it('unwraps the envelope and sends auth + salon headers', async () => {
    const tokens = new MemoryTokenStore();
    tokens.set(pair(1));
    const fetchImpl = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer a1');
      expect((init!.headers as Record<string, string>)['X-Salon-Id']).toBe('salon-1');
      return json(200, { data: { ok: true } });
    });
    const http = new Http({ baseUrl: 'http://api/api/v1', tokens, salonId: () => 'salon-1', fetchImpl: fetchImpl as typeof fetch });
    await expect(http.get('/x')).resolves.toEqual({ ok: true });
  });

  it('calls fetch without binding it to the client (browsers reject window.fetch with another `this`)', async () => {
    const original = globalThis.fetch;
    const seen: unknown[] = [];
    globalThis.fetch = function (this: unknown) { seen.push(this); return Promise.resolve(json(200, { data: 1 })); } as unknown as typeof fetch;
    try {
      const http = new Http({ baseUrl: 'http://api/api/v1', tokens: new MemoryTokenStore() });
      await expect(http.get('/x', undefined, { auth: false, salon: false })).resolves.toBe(1);
      expect(seen[0]).toBeUndefined();
    } finally {
      globalThis.fetch = original;
    }
  });

  it('uploads a file as multipart without forcing a JSON content type', async () => {
    const tokens = new MemoryTokenStore();
    tokens.set(pair(1));
    const fetchImpl = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init!.method).toBe('PUT');
      expect((init!.headers as Record<string, string>)['Content-Type']).toBeUndefined();
      const form = init!.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      const file = form.get('file') as File;
      expect(file.name).toBe('logo.png');
      expect(await file.text()).toBe('png-bytes');
      return json(200, { data: { logo_url: 'https://cdn/x.webp' } });
    });
    const http = new Http({ baseUrl: 'http://api/api/v1', tokens, salonId: () => 's1', fetchImpl: fetchImpl as typeof fetch });
    const file = new File(['png-bytes'], 'logo.png', { type: 'image/png' });
    await expect(http.upload('/salons/current/logo', file)).resolves.toEqual({ logo_url: 'https://cdn/x.webp' });
  });

  it('maps error bodies to ApiError with the server code', async () => {
    const http = new Http({ baseUrl: '', tokens: new MemoryTokenStore(), fetchImpl: (async () => json(409, { error: { code: 'SLOT_UNAVAILABLE', message: 'taken', request_id: 'req-1' } })) as typeof fetch });
    const err = await http.post('/b', {}).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: 'SLOT_UNAVAILABLE', requestId: 'req-1' });
  });

  it('refreshes once for concurrent 401s and retries', async () => {
    const tokens = new MemoryTokenStore();
    tokens.set(pair(1));
    const refresh = jest.fn(async () => pair(2));
    const fetchImpl = jest.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const auth = (init!.headers as Record<string, string>).Authorization;
      return auth === 'Bearer a2' ? json(200, { data: 'ok' }) : json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' } });
    });
    const http = new Http({ baseUrl: '', tokens, refresh, fetchImpl: fetchImpl as typeof fetch });
    await expect(Promise.all([http.get('/1'), http.get('/2'), http.get('/3')])).resolves.toEqual(['ok', 'ok', 'ok']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(tokens.get()?.access_token).toBe('a2');
  });

  it('clears the session when refresh fails', async () => {
    const tokens = new MemoryTokenStore();
    tokens.set(pair(1));
    const expired = jest.fn();
    const http = new Http({
      baseUrl: '', tokens, onSessionExpired: expired,
      refresh: async () => { throw new Error('reused'); },
      fetchImpl: (async () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'no' } })) as typeof fetch,
    });
    await expect(http.get('/x')).rejects.toMatchObject({ status: 401 });
    expect(tokens.get()).toBeNull();
    expect(expired).toHaveBeenCalled();
  });

  it('reports network failures distinctly', async () => {
    const http = new Http({ baseUrl: '', tokens: new MemoryTokenStore(), fetchImpl: (async () => { throw new TypeError('offline'); }) as typeof fetch });
    await expect(http.get('/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('builds query strings, joining arrays and skipping empties', () => {
    expect(toQueryString({ a: 1, b: ['x', 'y'], c: undefined, d: '', e: false })).toBe('?a=1&b=x%2Cy&e=false');
  });
});
