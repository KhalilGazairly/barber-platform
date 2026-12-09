import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { SmsService } from '../src/modules/messaging/sms.service';
import { PasswordService } from '../src/modules/auth/password.service';

export interface TestCtx {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  sms: SmsService;
  prisma: PrismaClient;
}

export async function createTestApp(): Promise<TestCtx> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.init();
  return {
    app,
    http: () => request(app.getHttpServer()),
    sms: app.get(SmsService),
    prisma: new PrismaClient({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } }),
  };
}

let phoneCounter = Math.floor(Math.random() * 9_000_000);
/** Unique valid Egyptian mobile number per call. */
export function nextPhone(): string {
  phoneCounter = (phoneCounter + 7919) % 100_000_000;
  return `+2010${String(phoneCounter).padStart(8, '0')}`;
}

export function lastOtp(t: TestCtx, phone: string): string {
  const msgs = t.sms.sentMessages().filter((m) => m.to === phone);
  const m = /(\d{6})/.exec(msgs[msgs.length - 1]?.body ?? '');
  if (!m) throw new Error(`no OTP sent to ${phone}`);
  return m[1];
}

export interface RegisteredSalon {
  salonId: string;
  branchId: string;
  userId: string;
  phone: string;
  password: string;
  token: string;
  refreshToken: string;
  auth: (req: request.Test) => request.Test;
}

export async function registerSalon(t: TestCtx, name = 'Test Salon'): Promise<RegisteredSalon> {
  const phone = nextPhone();
  const password = 'Str0ng-pass!';
  await t.http().post('/api/v1/auth/send-otp').send({ phone, purpose: 'register' }).expect(200);
  const verify = await t.http().post('/api/v1/auth/verify-otp').send({ phone, purpose: 'register', code: lastOtp(t, phone) }).expect(200);
  const res = await t.http().post('/api/v1/auth/register').send({
    full_name: 'Owner ' + name,
    phone,
    password,
    phone_verification_token: verify.body.data.verification_token,
    salon: { name },
    branch: { name: 'Main Branch', city: 'Cairo' },
  });
  if (res.status !== 201) throw new Error(`register failed ${res.status} ${JSON.stringify(res.body)}`);
  const d = res.body.data;
  const token = d.tokens.access_token;
  return {
    salonId: d.salon.id, branchId: d.branch.id, userId: d.user.id, phone, password, token,
    refreshToken: d.tokens.refresh_token,
    auth: (req) => req.set('Authorization', `Bearer ${token}`).set('X-Salon-Id', d.salon.id),
  };
}

/** Creates a platform SUPER_ADMIN directly (bootstrap path used by scripts/create-super-admin). */
export async function createSuperAdmin(t: TestCtx): Promise<{ token: string; userId: string }> {
  const phone = nextPhone();
  const role = await t.prisma.roles.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
  const hash = await t.app.get(PasswordService).hash('Admin-pass-123');
  const user = await t.prisma.users.create({ data: { full_name: 'Admin', phone_normalized: phone, password_hash: hash, platform_role_id: role.id } });
  const res = await t.http().post('/api/v1/auth/login').send({ phone, password: 'Admin-pass-123' }).expect(200);
  return { token: res.body.data.tokens.access_token, userId: user.id };
}

export const bearer = (token: string, salonId?: string) => (req: request.Test) => {
  req.set('Authorization', `Bearer ${token}`);
  if (salonId) req.set('X-Salon-Id', salonId);
  return req;
};

/** Runs test queries with a salon RLS context (the test client connects as the app role). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function asSalon<T>(t: TestCtx, salonId: string, fn: (tx: any) => Promise<T>): Promise<T> {
  return t.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.salon_id', ${salonId}, true)`;
    return fn(tx);
  });
}
