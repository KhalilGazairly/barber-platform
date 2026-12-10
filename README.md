# Barber Management Platform (Egypt)

Multi-tenant SaaS for barber salons: a **business app** for owners and staff, a **customer app**, and a
**platform admin dashboard**, served by one NestJS API on PostgreSQL with row-level security.
Arabic first (RTL), English secondary; EGP; Africa/Cairo.

| Path | What |
|---|---|
| `apps/api` | NestJS REST API `/api/v1`, Swagger at `/api/docs`, Socket.IO `/queue`, BullMQ jobs, Prisma |
| `apps/business-mobile` | Expo app: salon sign-up, salon setup, dashboard, appointments, live queue, customers, POS checkout |
| `apps/customer-mobile` | Expo app: salon directory, OTP sign-in, booking, live queue ticket, loyalty, profile |
| `apps/admin-dashboard` | Vite + React: salons, subscriptions, payments, plans, admins, audit log |
| `packages/*` | shared validation (Zod), types, typed API client, mobile UI kit, design tokens, env schema |
| `docs/` | [PRD](docs/PRD.md) · [Business rules](docs/BUSINESS_RULES.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE_SCHEMA.md) · [ERD](docs/ERD.md) · [API](docs/API_SPECIFICATION.md) · [Deployment](docs/DEPLOYMENT.md) · [Plan & status](docs/IMPLEMENTATION_PLAN.md) |

## Quick start

Requires Node 22, pnpm 10 and Docker.

```bash
cp .env.example .env            # then replace every secret with your own random values
docker compose -f infrastructure/docker/docker-compose.yml up -d
pnpm install
pnpm build:packages
pnpm db:migrate
pnpm db:seed                    # demo salon; prints the owner phone and a generated password
pnpm dev:api                    # http://localhost:3000/api/docs
```

Clients (each reads the API URL from its env: `EXPO_PUBLIC_API_URL` / `VITE_API_URL`):

```bash
pnpm --filter @barber/customer-mobile start
pnpm --filter @barber/business-mobile start
pnpm --filter @barber/admin-dashboard dev
```

Create a platform admin (credentials from the environment only):

```bash
ADMIN_PHONE=+2010XXXXXXXX ADMIN_PASSWORD='<12+ chars>' pnpm --filter @barber/api admin:create
```

In development the SMS driver is `console`: OTP codes are printed in the API log.

## Tests

```bash
pnpm test        # builds packages, resets the test DB, runs every workspace's tests
pnpm typecheck
```

The API tests need PostgreSQL and Redis from docker-compose and `TEST_DATABASE_URL` /
`TEST_MIGRATION_DATABASE_URL` in `.env`.

Last full run (2026-12-09): **153 tests passing**. That is 122 API tests (13 suites, including Salon A vs B
isolation), 7 api-client, 12 validation, 4 mobile-core, 2 customer app, 6 business app and 3 admin dashboard.
Typecheck passes in every workspace. The browser smoke runs are described in the implementation plan.

## Product decisions

1. Customers are local to each salon: `UNIQUE(salon_id, phone_normalized)`.
2. Payments are taken onsite through the POS (cash, card, mobile wallet, bank transfer), with split and partial payments. There is no online payment gateway.
3. Each barber has one active branch, and transfers keep the history.
4. The walk-in queue supports both customer choice and automatic assignment.
5. Commission is configurable: per barber or service, percentage or fixed, before or after discount. It is stored as a snapshot, with priority Barber+Service → Barber → Service → Salon.
6. Salons sign themselves up, with a 14-day trial.

Defaults chosen where the brief was silent are listed in the [PRD §6](docs/PRD.md) and [business rules](docs/BUSINESS_RULES.md#defaults-chosen-where-the-brief-was-silent).

## Known limitations

- Salon logos and staff photos can be uploaded from the business app (**More → Salon setup → Logo and photos**). Other attachments (receipts) are not supported. In development files are stored on disk (`STORAGE_DRIVER=local`); production uses S3 or an S3-compatible store.
- Plan feature flags are stored but not enforced. The branch and staff limits are enforced.
- A new salon can register and set up from the business app (**More → Salon setup**): services and categories, barbers (services, hours, branch transfer, time off), branch hours, booking/queue/VAT settings, commission rules, loyalty program and rewards, membership plans, team members and barber sign-ins (temporary password; barbers change it with *Forgot password*). **More → Commission payouts** shows what each barber is due and records payouts (idempotent, voidable); a barber sees only *My commission*. Invoices can be refunded in full or in part (commission and points reversed). **More → Reports** shows sales, collections by method, refunds, expenses, commissions and net profit, plus barber, service and customer reports; **More → Close the day** reconciles the cash drawer (expected vs counted, float kept, reopen with a reason); **More → Expenses** records rent, salaries, supplies and cash paid from the drawer (the front desk records, owners and managers void). Still API-only: campaigns, inventory and extra branches.
- Production needs a real SMS gateway (`SMS_DRIVER=http`) and Firebase credentials (`PUSH_DRIVER=fcm`). iOS push through FCM also needs the Firebase iOS SDK.
- Rate limiting is in memory per instance. Socket.IO needs sticky sessions or the Redis adapter to run with several replicas.
- Loyalty points don't expire. Refunds of product lines don't restock automatically. Booking holds have no endpoints.

See [IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md#remaining-work) for the full list.
