# Architecture

## Overview

A **modular monolith** in a pnpm workspace. One NestJS API serves three clients; PostgreSQL is the
system of record and enforces tenant isolation itself (row-level security), so a bug in a query
cannot leak another salon's data.

```
apps/
  api/               NestJS REST API (/api/v1), Socket.IO (/queue), BullMQ jobs, Prisma
  business-mobile/   Expo (React Native) app for owners, managers, receptionists, barbers
  customer-mobile/   Expo app for salon customers
  admin-dashboard/   Vite + React SPA for platform administrators
packages/
  validation/        Zod schemas: the single source of request contracts (API + apps)
  shared-types/      enums, permission codes, error codes, API envelope types
  api-client/        typed fetch client: envelope, errors, token refresh, business/customer clients
  mobile-core/       RN UI kit, theme, Arabic-first i18n (RTL), EGP/Cairo formatting, secure storage
  design-system/     colour, spacing and type tokens shared by every UI
  configuration/     environment schema (Zod) shared by API and scripts
infrastructure/      docker-compose (Postgres, Redis, MinIO), API Dockerfile, DB role bootstrap
docs/                PRD, business rules, this file, schema, API, deployment, plan
```

```mermaid
flowchart LR
  subgraph Clients
    B[Business app<br/>Expo] -- REST + Socket.IO --> API
    C[Customer app<br/>Expo] -- REST + Socket.IO --> API
    A[Admin dashboard<br/>React] -- REST --> API
  end
  API[NestJS API<br/>modular monolith] -->|Prisma, app_runtime role, RLS| PG[(PostgreSQL 16)]
  API -->|BullMQ, rate state| R[(Redis 7)]
  API -->|push| FCM[Firebase Cloud Messaging]
  API -->|SMS OTP| SMS[SMS gateway]
  W[Job scheduler<br/>same image, JOBS_ENABLED=true] --> R
  W --> PG
```

## API modules (`apps/api/src/modules`)

| Module | Responsibility |
|---|---|
| auth | phone + password login, OTP (register / reset), sessions, rotating refresh tokens with reuse detection |
| salons, branches, saas | salon profile/settings, members and roles, branches and hours, self-registration (decision #6), trial and subscription state, plan limits |
| staff, services | barbers (single active branch, transfers keep history — decision #3), working hours, time off, services, per-branch price/duration overrides |
| customers, customer-portal | salon-local customers (decision #1), notes, consents ledger; customer OTP auth, public directory, booking, profile |
| scheduling, appointments | availability engine, booking with advisory locks + exclusion constraints, status machine, reschedule history |
| queue | daily walk-in queue per branch, customer choice and automatic assignment (decision #4), ETAs, realtime gateway |
| pos | invoices (draft → issued → paid), split/partial onsite payments (decision #2), refunds, voids, gapless numbering, inventory, expenses |
| commissions | configurable rules (decision #5), snapshot transactions on payment, proportional reversal on refund, payouts |
| loyalty | points ledger, rewards and redemption codes, memberships sold through the POS |
| marketing, notifications, messaging | campaigns (push), reviews, notification outbox + dispatcher, SMS and FCM drivers |
| reports | dashboard, sales, staff performance, services, customers |
| jobs | BullMQ schedulers: notification dispatch, campaigns, subscription/membership/reward expiry, hold cleanup, birthdays |
| platform-admin | platform overview, salon status, plans, subscription payments, audit log |
| audit | append-only audit trail for salon and platform actions |

Modules talk through injected services, never through each other's tables directly where a
service exists (e.g. POS calls `CommissionsService.generateForInvoice` and `LoyaltyService.earnForInvoice`
inside its own transaction).

## Multi-tenancy

* Every tenant table has `salon_id`. PostgreSQL **RLS** policies compare it with `app_current_salon_id()`,
  which reads the transaction-local setting `app.salon_id`.
* The API connects as **`app_runtime`**, which owns nothing and has no `BYPASSRLS`. Migrations run as the
  schema owner (`MIGRATION_DATABASE_URL`).
* `TenantDb.run(ctx, fn)` opens a transaction and sets `app.salon_id`, `app.user_id`, `app.customer_id`
  or `app.platform_admin` with `set_config(..., true)`, so the context dies with the transaction and pooled
  connections are never polluted.
* The salon id comes from the authenticated principal: business users pick a salon with `X-Salon-Id`,
  which is checked against an active membership row; customer tokens are bound to one salon. Request
  bodies never choose the tenant.
* Platform admins get a separate policy set that only exposes SaaS tables (salons, subscriptions,
  platform payments, counts) — never salon business data.
* Isolation is tested end to end: a dedicated tenancy suite plus Salon A vs Salon B cases in the appointments, customers, queue, POS and engagement suites.

## Concurrency and money

| Concern | Mechanism |
|---|---|
| Double booking | `pg_advisory_xact_lock` per barber during booking + an `EXCLUDE USING gist` constraint on `(staff_id, time range)` as the last line of defence |
| Queue tickets/positions | `SELECT … FOR UPDATE` on the queue row |
| Invoice numbers | gapless per-salon sequence row updated with `UPDATE … RETURNING` inside the issuing transaction |
| Payments / refunds | invoice row lock; idempotency keys; balance checks in the same transaction |
| Loyalty points, payouts | advisory locks per customer / per staff payout |
| Outbox dispatch | `FOR UPDATE SKIP LOCKED` so several workers can run |
| Money | `Prisma.Decimal`, half-up rounding to 2 decimals; VAT inclusive or exclusive per salon |
| Financial records | never hard-deleted: void/refund rows, append-only ledgers, DB triggers forbid edits of issued items |

## Realtime

Socket.IO namespace `/queue`. The handshake verifies the JWT (staff: token + salon membership;
customer: customer token). Events carry ids only (`queue.updated`, `queue.entry.updated`); clients
refetch through REST, so authorisation stays in one place. Apps keep a polling fallback.

## Background work

BullMQ repeatable jobs (Redis) run when `JOBS_ENABLED=true` (one or more worker replicas of the same
image). Each job iterates active salons and runs inside that salon's RLS context. Notifications are
written to an outbox table in the business transaction and delivered by the dispatcher with retries
and invalid-token revocation.

## Clients

* **Expo Router** apps, TanStack Query for server state, React Hook Form + Zod (shared schemas) for forms.
* Arabic is the default language with RTL; English is secondary. Money in EGP, times in Africa/Cairo.
* Visual kit (`packages/mobile-core/src/ui/brand.tsx`, `motion.tsx`): a barber pole that spins as the loading indicator, pole-stripe bands, photo-or-initial avatars, press-scale feedback with haptics, and empty states with a next action. Motion respects the OS reduced-motion setting.
* Look: every app uses the brand's dark theme, a warm shop interior with gold accents (`darkColors` in `packages/design-system`; the light palette stays in the tokens). Shared pieces in `mobile-core`: `Hero` (dark gold-edged panel), `Heading`/`Section` (serif title with a short gold rule), `Eyebrow`, `Ornament` (scissors rule), `Stepper` (booking steps), `Figure` (large amounts), and cards marked with a gold tick when selected. Navigation bars and the tab bar follow the same theme.
* Typography: Cairo for reading text and numbers, Amiri (bold) for titles and headings, in every app. The mobile apps bundle them through `@expo-google-fonts/cairo` and `@expo-google-fonts/amiri`; the admin dashboard self-hosts them through `@fontsource` (no external font CDN).
* Tokens live in the OS keychain (expo-secure-store). The admin dashboard keeps the access token in
  memory and the refresh token in `sessionStorage`.
* All data comes from the real API through `@barber/api-client`; no mock data in the apps.

## Key decisions (defaults chosen where the brief was silent)

| Topic | Decision |
|---|---|
| Commission base | Calculated on the line amount **excluding VAT** (after/before discount per rule) |
| Commission priority | barber+service → barber default → service default → salon default |
| Invoice numbering | numbers are assigned at *issue*; voided drafts also receive a number so the sequence stays gapless and auditable |
| Memberships | sold as an invoice line; the membership activates when the invoice is fully paid |
| Zero-total invoices | become `paid` when issued |
| Marketing | push channel only; recipients need the latest marketing consent = granted; birthday greetings also require consent |
| Appointment start | `start` is allowed from `confirmed` or `checked_in` |
| Customer sign-up | a correct OTP for an unknown phone returns `NAME_REQUIRED` without consuming the code; the app resends the same code with the name |
| Queue checkout | at most one live invoice per appointment / queue entry (unique partial indexes); repeated checkout returns it |
