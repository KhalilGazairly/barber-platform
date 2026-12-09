/**
 * Bootstraps a platform SUPER_ADMIN (the only account not created through an API flow).
 *
 *   ADMIN_PHONE=+2010xxxxxxxx ADMIN_NAME="Ops" ADMIN_PASSWORD='…' pnpm --filter @barber/api admin:create
 *
 * Credentials come from the environment only and are never logged.
 */
import 'reflect-metadata';
import { PrismaClient } from '@prisma/client';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PasswordService } from '../src/modules/auth/password.service';

async function main() {
  const phone = process.env.ADMIN_PHONE;
  const name = process.env.ADMIN_NAME ?? 'Platform Admin';
  const password = process.env.ADMIN_PASSWORD;
  if (!phone || !/^\+201[0125]\d{8}$/.test(phone)) throw new Error('ADMIN_PHONE must be an E.164 Egyptian mobile number');
  if (!password || password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');

  const ctx = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const hash = await ctx.get(PasswordService).hash(password);
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL } } });
  try {
    const role = await prisma.roles.findUniqueOrThrow({ where: { code: 'SUPER_ADMIN' } });
    const user = await prisma.users.upsert({
      where: { phone_normalized: phone },
      update: { platform_role_id: role.id, password_hash: hash },
      create: { full_name: name, phone_normalized: phone, password_hash: hash, platform_role_id: role.id },
    });
    console.log(`SUPER_ADMIN ready: ${user.id} (${phone})`);
  } finally {
    await prisma.$disconnect();
    await ctx.close();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
