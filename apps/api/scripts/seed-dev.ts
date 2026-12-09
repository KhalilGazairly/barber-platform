/**
 * Development seed: creates a demo salon through the API's own flows (registration,
 * services, staff, customers), so every business rule and audit entry applies.
 *
 *   pnpm --filter @barber/api db:seed
 *
 * Refuses to run in production or with a real SMS gateway (it reads the OTP from the
 * console SMS driver). The owner password comes from SEED_OWNER_PASSWORD, or a random
 * one is generated and printed once.
 */
import 'reflect-metadata';
import { randomBytes } from 'crypto';
import request from 'supertest';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { getEnv } from '../src/config/env';
import { SmsService } from '../src/modules/messaging/sms.service';

async function main() {
  const env = getEnv();
  if (env.NODE_ENV === 'production') throw new Error('seed-dev must not run in production');
  if (env.SMS_DRIVER !== 'console') throw new Error('seed-dev needs SMS_DRIVER=console');

  const app = await NestFactory.create(AppModule, { logger: ['error'] });
  configureApp(app);
  await app.init();
  const http = () => request(app.getHttpServer());
  const sms = app.get(SmsService);
  const otp = (phone: string) => /(\d{6})/.exec(sms.sentMessages().filter((m) => m.to === phone).at(-1)?.body ?? '')?.[1] ?? '';
  const ok = (r: request.Response, what: string) => {
    if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
  };

  const phone = process.env.SEED_OWNER_PHONE ?? '+201000000001';
  const password = process.env.SEED_OWNER_PASSWORD ?? `Dev-${randomBytes(6).toString('base64url')}1!`;

  const existing = await http().post('/api/v1/auth/login').send({ phone, password });
  if (existing.status === 200) {
    console.log(`Seed owner ${phone} already exists; nothing to do.`);
    await app.close();
    return;
  }

  ok(await http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' }), 'send-otp');
  const v = ok(await http().post('/api/v1/auth/verify-otp').send({ phone, purpose: 'register', code: otp(phone) }), 'verify-otp');
  const reg = ok(await http().post('/api/v1/auth/register').send({
    full_name: 'مالك تجريبي', phone, password, phone_verification_token: v.verification_token,
    salon: { name: 'صالون التجربة' }, branch: { name: 'الفرع الرئيسي', city: 'القاهرة' },
  }), 'register');
  const salonId: string = reg.salon.id;
  const branchId: string = reg.branch.id;
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${reg.tokens.access_token}`).set('X-Salon-Id', salonId);

  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day_of_week: d, start_minute: 10 * 60, end_minute: 23 * 60 }));
  ok(await auth(http().patch(`/api/v1/branches/${branchId}`)).send({ working_hours: hours }), 'branch hours');

  const services: Record<string, string> = {};
  for (const [ar, en, price, dur] of [
    ['قص شعر', 'Haircut', '150.00', 30], ['تهذيب ذقن', 'Beard trim', '80.00', 20], ['قص شعر وذقن', 'Haircut & beard', '200.00', 45], ['صبغة', 'Hair color', '300.00', 60],
  ] as const) {
    services[en] = ok(await auth(http().post('/api/v1/services')).send({ name_ar: ar, name_en: en, default_price: price, default_duration_minutes: dur }), `service ${en}`).id;
  }
  for (const name of ['أحمد', 'محمود', 'يوسف']) {
    ok(await auth(http().post('/api/v1/staff')).send({ display_name: name, branch_id: branchId, service_ids: Object.values(services), working_hours: hours }), `staff ${name}`);
  }
  for (const [name, p] of [['كريم علي', '+201000000101'], ['عمر حسن', '+201000000102'], ['مصطفى سامي', '+201000000103']]) {
    ok(await auth(http().post('/api/v1/customers')).send({ full_name: name, phone: p }), `customer ${name}`);
  }
  ok(await auth(http().patch('/api/v1/salons/current/settings')).send({ allow_online_booking: true }), 'settings');

  // A loyalty program: 10 points per visit, two rewards.
  ok(await auth(http().put('/api/v1/loyalty/program')).send({ is_active: true, earn_type: 'per_visit', points_per_visit: 10 }), 'loyalty program');
  ok(await auth(http().post('/api/v1/loyalty/rewards')).send({ name_ar: 'تهذيب ذقن مجاناً', name_en: 'Free beard trim', reward_type: 'free_service', service_id: services['Beard trim'], points_cost: 50 }), 'reward 1');
  ok(await auth(http().post('/api/v1/loyalty/rewards')).send({ name_ar: 'خصم ٢٠٪', name_en: '20% off', reward_type: 'discount_percent', discount_value: '20', points_cost: 120 }), 'reward 2');

  console.log('Seeded demo salon');
  console.log(`  salon_id: ${salonId}`);
  console.log(`  owner:    ${phone}`);
  if (!process.env.SEED_OWNER_PASSWORD) console.log(`  password: ${password}   (generated; set SEED_OWNER_PASSWORD to choose one)`);
  await app.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
