import { TestCtx, createTestApp, lastOtp, nextPhone, registerSalon } from './helpers';

describe('Authentication (integration)', () => {
  let t: TestCtx;
  beforeAll(async () => { t = await createTestApp(); });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  it('registers via OTP and logs in with password', async () => {
    const s = await registerSalon(t, 'Auth Salon');
    const login = await t.http().post('/api/v1/auth/login').send({ phone: s.phone, password: s.password }).expect(200);
    expect(login.body.data.tokens.access_token).toBeDefined();
    expect(login.body.data.user).not.toHaveProperty('password_hash');
    expect(login.body.data.salons).toEqual([expect.objectContaining({ salon_id: s.salonId, role: 'OWNER' })]);

    const me = await t.http().get('/api/v1/auth/me').set('Authorization', `Bearer ${login.body.data.tokens.access_token}`).expect(200);
    expect(me.body.data.user.id).toBe(s.userId);
    expect(JSON.stringify(me.body)).not.toMatch(/password_hash|code_hash|refresh_token_hash/);
  });

  it('accepts local Egyptian phone formats', async () => {
    const s = await registerSalon(t, 'Phone Format Salon');
    const local = '0' + s.phone.slice(3); // +2010xxxxxxxx -> 010xxxxxxxx
    await t.http().post('/api/v1/auth/login').send({ phone: local, password: s.password }).expect(200);
  });

  it('rejects registration without a valid phone verification token', async () => {
    const res = await t.http().post('/api/v1/auth/register').send({
      full_name: 'X', phone: nextPhone(), password: 'Str0ng-pass!', phone_verification_token: 'x'.repeat(40),
      salon: { name: 'S' }, branch: { name: 'B' },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('OTP_INVALID');
  });

  it('rejects an expired OTP', async () => {
    const phone = nextPhone();
    const sent = await t.http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' }).expect(200);
    expect(sent.body.data.demo_code).toBeUndefined(); // only demo servers reveal the code
    await t.prisma.otp_verifications.updateMany({ where: { phone_normalized: phone }, data: { expires_at: new Date(Date.now() - 1000) } });
    const res = await t.http().post('/api/v1/auth/verify-otp').send({ phone, purpose: 'register', code: lastOtp(t, phone) });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('OTP_EXPIRED');
  });

  it('limits OTP attempts and is single-use', async () => {
    const phone = nextPhone();
    await t.http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' }).expect(200);
    const code = lastOtp(t, phone);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await t.http().post('/api/v1/auth/verify-otp').send({ phone, purpose: 'register', code: wrong });
      expect(r.body.error.code).toBe('OTP_INVALID');
    }
    const blocked = await t.http().post('/api/v1/auth/verify-otp').send({ phone, purpose: 'register', code });
    expect(blocked.body.error.code).toBe('OTP_TOO_MANY_ATTEMPTS');
    const row = await t.prisma.otp_verifications.findFirstOrThrow({ where: { phone_normalized: phone } });
    expect(row.code_hash).not.toContain(code);
  });

  it('enforces OTP resend cool-down', async () => {
    const phone = nextPhone();
    await t.http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' }).expect(200);
    const again = await t.http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' });
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe('OTP_RESEND_TOO_SOON');
  });

  it('logs in with OTP (purpose=login)', async () => {
    const s = await registerSalon(t, 'OTP Login Salon');
    await t.http().post('/api/v1/auth/send-otp').send({ phone: s.phone, purpose: 'login' }).expect(200);
    const res = await t.http().post('/api/v1/auth/verify-otp').send({ phone: s.phone, purpose: 'login', code: lastOtp(t, s.phone) }).expect(200);
    expect(res.body.data.tokens.refresh_token).toBeDefined();
  });

  it('rotates refresh tokens and detects reuse', async () => {
    const s = await registerSalon(t, 'Refresh Salon');
    const r1 = await t.http().post('/api/v1/auth/refresh').send({ refresh_token: s.refreshToken }).expect(200);
    const second = r1.body.data.refresh_token;
    expect(second).not.toBe(s.refreshToken);
    // re-using the first (rotated) token revokes the whole family
    const reuse = await t.http().post('/api/v1/auth/refresh').send({ refresh_token: s.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    const afterReuse = await t.http().post('/api/v1/auth/refresh').send({ refresh_token: second });
    expect(afterReuse.status).toBe(401);
    await t.http().get('/api/v1/auth/me').set('Authorization', `Bearer ${r1.body.data.access_token}`).expect(401);
  });

  it('revokes the session on logout', async () => {
    const s = await registerSalon(t, 'Logout Salon');
    await t.http().post('/api/v1/auth/logout').set('Authorization', `Bearer ${s.token}`).expect(200);
    await t.http().get('/api/v1/auth/me').set('Authorization', `Bearer ${s.token}`).expect(401);
    await t.http().post('/api/v1/auth/refresh').send({ refresh_token: s.refreshToken }).expect(401);
  });

  it('locks the account after 5 failed logins', async () => {
    const s = await registerSalon(t, 'Lockout Salon');
    for (let i = 0; i < 5; i++) {
      const r = await t.http().post('/api/v1/auth/login').send({ phone: s.phone, password: 'wrong-password' });
      expect(r.status).toBe(401);
    }
    const locked = await t.http().post('/api/v1/auth/login').send({ phone: s.phone, password: s.password });
    expect(locked.status).toBe(423);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('resets the password with OTP and revokes sessions', async () => {
    const s = await registerSalon(t, 'Reset Salon');
    await t.http().post('/api/v1/auth/send-otp').send({ phone: s.phone, purpose: 'reset_password' }).expect(200);
    const v = await t.http().post('/api/v1/auth/verify-otp').send({ phone: s.phone, purpose: 'reset_password', code: lastOtp(t, s.phone) }).expect(200);
    await t.http().post('/api/v1/auth/reset-password').send({ phone: s.phone, phone_verification_token: v.body.data.verification_token, new_password: 'N3w-password!' }).expect(200);
    await t.http().get('/api/v1/auth/me').set('Authorization', `Bearer ${s.token}`).expect(401);
    await t.http().post('/api/v1/auth/login').send({ phone: s.phone, password: 'N3w-password!' }).expect(200);
  });

  it('rejects requests without or with forged tokens', async () => {
    await t.http().get('/api/v1/auth/me').expect(401);
    await t.http().get('/api/v1/auth/me').set('Authorization', 'Bearer abc.def.ghi').expect(401);
  });

  it('rate limits auth endpoints', async () => {
    process.env.THROTTLE_DISABLED = 'false';
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        const r = await t.http().post('/api/v1/auth/login').send({ phone: nextPhone(), password: 'whatever-123' });
        statuses.push(r.status);
      }
      expect(statuses).toContain(429);
    } finally {
      process.env.THROTTLE_DISABLED = 'true';
    }
  });
});
