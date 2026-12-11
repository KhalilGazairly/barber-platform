import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadApiEnv } from '@barber/configuration';
import { appUrl, directUrl, loadTrialSecrets } from './release';

describe('release helpers', () => {
  const names = ['DB_APP_PASSWORD', 'JWT_ACCESS_SECRET', 'JWT_CUSTOMER_ACCESS_SECRET', 'OTP_HMAC_SECRET', 'REFRESH_TOKEN_HMAC_SECRET', 'ADMIN_PASSWORD'];
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => names.forEach((n) => { saved[n] = process.env[n]; delete process.env[n]; }));
  afterEach(() => names.forEach((n) => { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; }));

  it('generates trial secrets once and reuses them on the next start', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trial-')), 'secrets.json');
    expect(loadTrialSecrets(file).generatedAdminPassword).toBe(true);
    const first = Object.fromEntries(names.map((n) => [n, process.env[n]]));
    expect(first.JWT_ACCESS_SECRET!.length).toBeGreaterThanOrEqual(32);
    expect(first.ADMIN_PASSWORD!.length).toBeGreaterThanOrEqual(12);
    expect(fs.statSync(file).mode & 0o077).toBe(0);
    names.forEach((n) => delete process.env[n]);
    loadTrialSecrets(file);
    expect(Object.fromEntries(names.map((n) => [n, process.env[n]]))).toEqual(first);
  });

  it('keeps secrets that are given and does not report a generated admin password', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trial-')), 'secrets.json');
    process.env.ADMIN_PASSWORD = 'given-password-123';
    expect(loadTrialSecrets(file).generatedAdminPassword).toBe(false);
    expect(process.env.ADMIN_PASSWORD).toBe('given-password-123');
  });

  it('uses the direct Neon host and the barber_app login', () => {
    const owner = directUrl('postgresql://owner:pw@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require');
    expect(owner).toContain('ep-x.eu-central-1.aws.neon.tech');
    expect(appUrl(owner, 'a/b+c=')).toMatch(/^postgresql:\/\/barber_app:a%2Fb%2Bc%3D@ep-x\./);
  });

  it('accepts a same-origin path for uploads, but not other relative values', () => {
    const base = { JWT_ACCESS_SECRET: 'x'.repeat(32), JWT_CUSTOMER_ACCESS_SECRET: 'x'.repeat(32), OTP_HMAC_SECRET: 'x'.repeat(32), REFRESH_TOKEN_HMAC_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgresql://a@b/c' };
    expect(loadApiEnv({ ...base, PUBLIC_UPLOADS_URL: '/uploads' }).PUBLIC_UPLOADS_URL).toBe('/uploads');
    expect(() => loadApiEnv({ ...base, PUBLIC_UPLOADS_URL: 'uploads' })).toThrow();
    expect(() => loadApiEnv({ ...base, PUBLIC_UPLOADS_URL: '//evil.example/x' })).toThrow();
  });
});
