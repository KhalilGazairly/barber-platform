/**
 * Container entry point: prepares the database, then starts the API (dist/main.js).
 *
 * With MIGRATION_DATABASE_URL set (single-container hosting without a release step, such as a
 * free trial server), on every start it:
 *   1. makes sure the runtime roles exist: `app_runtime` (NOLOGIN) and the API's login `barber_app`
 *      (NOBYPASSRLS, password DB_APP_PASSWORD), so row-level security applies to the API;
 *   2. runs pending migrations as the owner (`prisma migrate deploy`);
 *   3. derives DATABASE_URL for `barber_app` when it isn't given;
 *   4. creates or updates the platform admin from ADMIN_PHONE / ADMIN_PASSWORD (optional).
 * With TRIAL_SECRETS_FILE set (the one-machine trial in infrastructure/trial), secrets that aren't
 * given are generated once and kept in that file (on the container's volume), and the generated
 * admin password is printed so the person running the trial can sign in.
 * Without it, it only starts the API (migrations then run as a separate release job).
 * Secrets are never logged, except the generated trial admin password described above.
 */
import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

const log = (m: string) => console.log(`[release] ${m}`);

/** Neon hands out a pooled host by default; migrations and session settings need the direct one. */
export function directUrl(url: string): string {
  const u = new URL(url);
  u.hostname = u.hostname.replace('-pooler.', '.');
  return u.toString();
}

export function appUrl(ownerUrl: string, password: string): string {
  const u = new URL(ownerUrl);
  u.username = 'barber_app';
  u.password = encodeURIComponent(password);
  return u.toString();
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function ensureRoles(ownerUrl: string, appPassword: string): Promise<void> {
  const db = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
  try {
    await db.$executeRawUnsafe(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN CREATE ROLE app_runtime NOLOGIN NOBYPASSRLS NOSUPERUSER; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'barber_app') THEN CREATE ROLE barber_app LOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE; END IF;
    END $$`);
    await db.$executeRawUnsafe(`ALTER ROLE barber_app WITH LOGIN PASSWORD ${quote(appPassword)}`);
    await db.$executeRawUnsafe('GRANT app_runtime TO barber_app');
    // Tenant isolation depends on it: refuse to start if the API's login could skip RLS.
    const [r] = await db.$queryRawUnsafe<{ rolbypassrls: boolean; rolsuper: boolean }[]>("SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'barber_app'");
    if (!r || r.rolbypassrls || r.rolsuper) throw new Error('barber_app must not be a superuser or bypass row-level security');
    log('database roles ready');
  } finally {
    await db.$disconnect();
  }
}

function migrate(ownerUrl: string): void {
  const schema = path.resolve(__dirname, '../prisma/schema.prisma');
  execFileSync('prisma', ['migrate', 'deploy', '--schema', schema], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: ownerUrl } });
}

async function ensureAdmin(ownerUrl: string): Promise<void> {
  const phone = process.env.ADMIN_PHONE;
  const password = process.env.ADMIN_PASSWORD;
  if (!phone || !password) return;
  if (!/^\+201[0125]\d{8}$/.test(phone)) throw new Error('ADMIN_PHONE must be an E.164 Egyptian mobile number, e.g. +2010xxxxxxxx');
  if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
  const db = new PrismaClient({ datasources: { db: { url: ownerUrl } } });
  try {
    const role = await db.roles.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const hash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    await db.users.upsert({
      where: { phone_normalized: phone },
      update: { platform_role_id: role.id, password_hash: hash },
      create: { full_name: process.env.ADMIN_NAME || 'Platform Admin', phone_normalized: phone, password_hash: hash, platform_role_id: role.id },
    });
    log('platform admin ready');
  } finally {
    await db.$disconnect();
  }
}

const TRIAL_SECRETS: Record<string, number> = {
  DB_APP_PASSWORD: 32, JWT_ACCESS_SECRET: 48, JWT_CUSTOMER_ACCESS_SECRET: 48,
  OTP_HMAC_SECRET: 48, REFRESH_TOKEN_HMAC_SECRET: 48, ADMIN_PASSWORD: 12,
};

/** Fills missing secrets from the trial secrets file, generating (and saving) any not there yet. */
export function loadTrialSecrets(file: string): { generatedAdminPassword: boolean } {
  const saved: Record<string, string> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  let changed = false;
  let generatedAdminPassword = false;
  for (const [name, bytes] of Object.entries(TRIAL_SECRETS)) {
    if (process.env[name]) continue;
    if (!saved[name]) {
      saved[name] = randomBytes(bytes).toString('base64url').slice(0, Math.max(bytes, 12));
      changed = true;
    }
    if (name === 'ADMIN_PASSWORD') generatedAdminPassword = true;
    process.env[name] = saved[name];
  }
  if (changed) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(saved, null, 2), { mode: 0o600 });
    log('trial secrets generated');
  }
  return { generatedAdminPassword };
}

async function release(): Promise<void> {
  const trialFile = process.env.TRIAL_SECRETS_FILE;
  const trial = trialFile ? loadTrialSecrets(trialFile) : null;
  const owner = process.env.MIGRATION_DATABASE_URL;
  if (owner) {
    const ownerUrl = directUrl(owner);
    const appPassword = process.env.DB_APP_PASSWORD;
    if (!process.env.DATABASE_URL) {
      if (!appPassword) throw new Error('DB_APP_PASSWORD is required to create the API database login');
      process.env.DATABASE_URL = appUrl(ownerUrl, appPassword);
    }
    if (appPassword) await ensureRoles(ownerUrl, appPassword);
    migrate(ownerUrl);
    await ensureAdmin(ownerUrl);
    if (trial?.generatedAdminPassword && process.env.ADMIN_PHONE) {
      log(`admin login (trial): ${process.env.ADMIN_PHONE} / ${process.env.ADMIN_PASSWORD}`);
    }
  }
  // Uploads on the local disk are served by this API: point their URLs at its public address.
  if (!process.env.PUBLIC_UPLOADS_URL && process.env.RENDER_EXTERNAL_URL) {
    process.env.PUBLIC_UPLOADS_URL = `${process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '')}/uploads`;
  }
}

if (require.main === module) {
  release()
    .then(() => require('./main'))
    .catch((e: unknown) => {
      console.error(`[release] failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    });
}
