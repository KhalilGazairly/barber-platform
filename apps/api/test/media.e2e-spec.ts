import { existsSync, readFileSync } from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { TestCtx, bearer, createTestApp, nextPhone } from './helpers';
import { Shop, setupShop } from './fixtures';
import { StorageService } from '../src/modules/storage/storage.service';

/** A real photo-like JPEG with EXIF metadata (orientation + a GPS-ish comment) to prove it gets stripped. */
async function jpeg(width = 900, height = 600): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#7A2E2E' } })
    .composite([{ input: Buffer.from(`<svg width="${width}" height="${height}"><circle cx="${width / 2}" cy="${height / 3}" r="120" fill="#C8A15A"/></svg>`) }])
    .jpeg()
    .withMetadata({ exif: { IFD0: { Make: 'TestCam', ImageDescription: 'GPS 30.0444,31.2357' } } })
    .toBuffer();
}

describe('Uploads: salon logo and barber photos (integration)', () => {
  let t: TestCtx;
  let A: Shop;
  let B: Shop;
  let storage: StorageService;

  beforeAll(async () => {
    t = await createTestApp();
    storage = t.app.get(StorageService);
    A = await setupShop(t, 'Media A');
    B = await setupShop(t, 'Media B');
  });
  afterAll(async () => { await t.prisma.$disconnect(); await t.app.close(); });

  const fileOnDisk = (url: string) => path.join(storage.localDir, storage.keyFromUrl(url)!);

  it('stores the logo as a 512 px WebP without metadata, serves it, and shows it to customers', async () => {
    const res = await A.auth(t.http().put('/api/v1/salons/current/logo')).attach('file', await jpeg(), 'logo.jpg').expect(200);
    const url: string = res.body.data.logo_url;
    expect(url).toMatch(new RegExp(`/uploads/salons/${A.salonId}/logo/[0-9a-f-]+\\.webp$`));

    const stored = readFileSync(fileOnDisk(url));
    const meta = await sharp(stored).metadata();
    expect(meta.format).toBe('webp');
    expect(Math.max(meta.width!, meta.height!)).toBe(512);
    expect(meta.exif).toBeUndefined();

    // served by the API with a header that lets the apps (another origin) display it
    const served = await t.http().get(new URL(url).pathname).expect(200);
    expect(served.headers['content-type']).toBe('image/webp');
    expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');

    // the public profile the customer app reads carries the logo
    const profile = await t.http().get(`/api/v1/public/salons/${A.salonId}`).expect(200);
    expect(profile.body.data.logo_url).toBe(url);
  });

  it('replacing the logo deletes the previous file; removing clears it', async () => {
    const first = (await A.auth(t.http().put('/api/v1/salons/current/logo')).attach('file', await jpeg(), 'a.jpg').expect(200)).body.data.logo_url;
    const second = (await A.auth(t.http().put('/api/v1/salons/current/logo')).attach('file', await jpeg(400, 400), 'b.jpg').expect(200)).body.data.logo_url;
    expect(second).not.toBe(first);
    expect(existsSync(fileOnDisk(first))).toBe(false);
    expect(existsSync(fileOnDisk(second))).toBe(true);

    await A.auth(t.http().delete('/api/v1/salons/current/logo')).expect(200);
    expect(existsSync(fileOnDisk(second))).toBe(false);
    const salon = await A.auth(t.http().get('/api/v1/salons/current')).expect(200);
    expect(salon.body.data.logo_url).toBeNull();

    // read as the application role inside salon A's tenant context (RLS)
    const audit = await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.salon_id', ${A.salonId}, true)`;
      return tx.audit_logs.findMany({ where: { action: { in: ['salon.logo_set', 'salon.logo_removed'] } } });
    });
    expect(audit.length).toBeGreaterThanOrEqual(3);
  });

  it('crops barber photos to a 512 px square and shows them in the public staff list', async () => {
    const res = await A.auth(t.http().put(`/api/v1/staff/${A.barber1}/photo`)).attach('file', await jpeg(1200, 800), 'ahmed.jpg').expect(200);
    const url: string = res.body.data.photo_url;
    expect(url).toContain(`/salons/${A.salonId}/staff/${A.barber1}/`);
    const meta = await sharp(readFileSync(fileOnDisk(url))).metadata();
    expect([meta.width, meta.height]).toEqual([512, 512]);

    const staff = await t.http().get(`/api/v1/public/salons/${A.salonId}/staff`).expect(200);
    expect(staff.body.data.find((s: { id: string }) => s.id === A.barber1).photo_url).toBe(url);

  });

  it('refuses files that are not images, unsupported formats, empty requests and files over 5 MB', async () => {
    const put = () => A.auth(t.http().put(`/api/v1/staff/${A.barber2}/photo`));
    const notImage = await put().attach('file', Buffer.from('%PDF-1.7 not an image'), 'doc.pdf').expect(422);
    expect(notImage.body.error.code).toBe('INVALID_IMAGE');
    const svg = await put().attach('file', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'), 'x.svg').expect(422);
    expect(svg.body.error.code).toBe('INVALID_IMAGE');
    await put().expect(400);
    const big = await put().attach('file', Buffer.alloc(5 * 1024 * 1024 + 10, 1), 'big.jpg').expect(413);
    expect(big.body.error.code).toBe('FILE_TOO_LARGE');
    const staff = await A.auth(t.http().get(`/api/v1/staff/${A.barber2}`)).expect(200);
    expect(staff.body.data.photo_url).toBeNull();
  });

  it('Salon A cannot set or remove photos of Salon B staff', async () => {
    await A.auth(t.http().put(`/api/v1/staff/${B.barber1}/photo`)).attach('file', await jpeg(), 'x.jpg').expect(404);
    await A.auth(t.http().delete(`/api/v1/staff/${B.barber1}/photo`)).expect(404);
    // nothing was written under salon B's folder by A
    expect(existsSync(path.join(storage.localDir, 'salons', B.salonId))).toBe(false);
  });

  it('a barber cannot change the logo or staff photos', async () => {
    const phone = nextPhone();
    await A.auth(t.http().post('/api/v1/salons/current/members')).send({ phone, full_name: 'Barber Two', role: 'BARBER', temporary_password: 'Temp-pass-2' }).expect(201);
    const login = await t.http().post('/api/v1/auth/login').send({ phone, password: 'Temp-pass-2' }).expect(200);
    const auth = bearer(login.body.data.tokens.access_token, A.salonId);
    await auth(t.http().put('/api/v1/salons/current/logo')).attach('file', await jpeg(), 'x.jpg').expect(403);
    await auth(t.http().put(`/api/v1/staff/${A.barber1}/photo`)).attach('file', await jpeg(), 'x.jpg').expect(403);
  });
});
