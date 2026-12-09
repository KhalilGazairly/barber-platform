import { addDays, localDate, zonedMinutesToUtc } from '../src/common/utils/time';
import { RegisteredSalon, TestCtx, lastOtp, nextPhone, registerSalon } from './helpers';

export const TZ = 'Africa/Cairo';
export const futureDate = (days = 3) => addDays(localDate(new Date(), TZ), days);
/** ISO instant for a local date + "HH:MM" in Cairo. */
export const at = (date: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return zonedMinutesToUtc(date, h * 60 + m, TZ).toISOString();
};

export interface Shop extends RegisteredSalon {
  haircut: string;
  beard: string;
  color: string;
  barber1: string;
  barber2: string;
  customer: string;
}

/** Salon with 3 services, 2 barbers (10:00–22:00 every day; barber2 does not do color) and 1 customer. */
export async function setupShop(t: TestCtx, name = 'Shop'): Promise<Shop> {
  const s = await registerSalon(t, name);
  const svc = async (name_ar: string, price: string, dur: number, buffer?: number) =>
    (await s.auth(t.http().post('/api/v1/services')).send({ name_ar, name_en: name_ar, default_price: price, default_duration_minutes: dur, buffer_minutes: buffer }).expect(201)).body.data.id as string;
  const haircut = await svc('قص شعر', '150.00', 30, 10);
  const beard = await svc('ذقن', '80', 20);
  const color = await svc('صبغة', '300', 60);
  const hours = Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 600, end_minute: 1320 }));
  const staff = async (display_name: string, service_ids: string[]) =>
    (await s.auth(t.http().post('/api/v1/staff')).send({ display_name, branch_id: s.branchId, service_ids, working_hours: hours }).expect(201)).body.data.id as string;
  const barber1 = await staff('Ahmed', [haircut, beard, color]);
  const barber2 = await staff('Mostafa', [haircut, beard]);
  const customer = (await s.auth(t.http().post('/api/v1/customers')).send({ full_name: 'Karim', phone: nextPhone() }).expect(201)).body.data.id as string;
  return { ...s, haircut, beard, color, barber1, barber2, customer };
}

/** Logs a customer into a salon through the customer app OTP flow. */
export async function customerLogin(t: TestCtx, salonId: string, phone = nextPhone(), fullName = 'App Customer') {
  await t.http().post('/api/v1/customer/auth/send-otp').send({ salon_id: salonId, phone }).expect(200);
  const res = await t.http().post('/api/v1/customer/auth/verify-otp').send({ salon_id: salonId, phone, code: lastOtp(t, phone), full_name: fullName }).expect(200);
  const token = res.body.data.tokens.access_token as string;
  return { phone, token, customerId: res.body.data.customer.id as string, refresh: res.body.data.tokens.refresh_token as string, auth: (r: import('supertest').Test) => r.set('Authorization', `Bearer ${token}`) };
}

/** Opens the branch and both barbers around the clock so "working now" holds whenever tests run. */
export async function openAllDay(t: TestCtx, s: Shop) {
  const hours = Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 0, end_minute: 1440 }));
  await s.auth(t.http().patch(`/api/v1/branches/${s.branchId}`)).send({ working_hours: hours }).expect(200);
  for (const id of [s.barber1, s.barber2]) {
    await s.auth(t.http().put(`/api/v1/staff/${id}/working-hours`)).send({ working_hours: hours }).expect(200);
  }
}
