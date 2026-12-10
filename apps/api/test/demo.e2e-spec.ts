import { TestCtx, createTestApp, nextPhone } from './helpers';
import { setupShop } from './fixtures';
import { resetEnvCache } from '../src/config/env';

/** DEMO_MODE (trial servers without an SMS gateway): the app receives the code it would have texted. */
describe('Demo mode (integration)', () => {
  let t: TestCtx;
  beforeAll(async () => {
    process.env.DEMO_MODE = 'true';
    resetEnvCache();
    t = await createTestApp();
  });
  afterAll(async () => {
    delete process.env.DEMO_MODE;
    resetEnvCache();
    await t.prisma.$disconnect(); await t.app.close();
  });

  it('returns the code for a delivered business OTP, which then verifies', async () => {
    const phone = nextPhone();
    const sent = (await t.http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' }).expect(200)).body.data;
    expect(sent.demo_code).toMatch(/^\d{6}$/);
    const v = await t.http().post('/api/v1/auth/verify-otp').send({ phone, purpose: 'register', code: sent.demo_code }).expect(200);
    expect(v.body.data.verification_token).toBeTruthy();
  });

  it('returns no code when nothing was sent (login for an unknown number)', async () => {
    const sent = (await t.http().post('/api/v1/auth/send-otp').send({ phone: nextPhone(), purpose: 'login' }).expect(200)).body.data;
    expect(sent.demo_code).toBeUndefined();
  });

  it('returns the code to customers signing in to a salon', async () => {
    const s = await setupShop(t, 'Demo Shop');
    const sent = (await t.http().post('/api/v1/customer/auth/send-otp').send({ salon_id: s.salonId, phone: nextPhone() }).expect(200)).body.data;
    expect(sent.demo_code).toMatch(/^\d{6}$/);
  });
});
