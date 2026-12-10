# Implementation Plan

Thirteen phases, each delivered as DB migration + API + client + tests. A phase is only marked
**done** when all four exist and the tests pass. Status as of 2026-12-09.

| # | Phase | Scope | Status |
|---|---|---|---|
| 1 | Foundation | pnpm monorepo, shared packages (validation, shared-types, configuration, design-system), docker-compose, env validation, SQL-first migrations, RLS context (`TenantDb`) | done |
| 2 | Identity, tenancy, SaaS | users, OTP, sessions with rotating refresh tokens, salon self-registration (decision #6), memberships/roles/permissions, branches, trial + subscriptions, plan limits, platform admin API | done |
| 3 | Staff & services | barbers with single active branch and transfer history (decision #3), working hours, time off, services, categories, per-branch overrides | done |
| 4 | Customers / CRM | salon-local customers (decision #1), notes, preferences, consent ledger, devices, customer OTP auth, public directory | done |
| 5 | Appointment engine | availability, booking with advisory lock + exclusion constraint, status machine, reschedule, customer booking API | done |
| 6 | Walk-in queue | daily queue, customer choice + automatic assignment (decision #4), ETAs, Socket.IO realtime, turn-approaching notifications | done |
| 7 | POS & inventory | invoices, onsite split/partial payments (decision #2), refunds, voids, gapless numbering, products, stock ledger, expenses | done |
| 8 | Commissions | configurable rules by barber/service/type/basis with priority and snapshots (decision #5), reversal on refund, payouts | done |
| 9 | Loyalty & memberships | points ledger, rewards and codes, memberships sold through the POS, usage limits | done |
| 10 | Engagement & reports | notification outbox + dispatcher (FCM), BullMQ jobs, push campaigns, reviews, dashboard and reports | done |
| 11 | Mobile apps | `@barber/api-client`, `@barber/mobile-core`, customer app, business app (Expo) | done — see limitations |
| 12 | Admin dashboard | platform admin SPA (salons, subscriptions, payments, plans, admins, audit) | done |
| 13 | Hardening & release | docs, deployment guide, seed/admin scripts, browser smoke tests | partly done — see *Remaining work* |

## Verification

* API: Jest + Supertest e2e suites against a real PostgreSQL (RLS active, app role) and Redis, plus unit
  tests for money and commission calculations. Salon A vs Salon B isolation tests in the tenancy,
  appointments, customers, queue, POS and engagement suites.
* api-client: unit tests (envelope, errors, refresh single-flight, browser fetch binding) and contract tests
  that run the typed client against the real API.
* Apps: jest-expo + Testing Library (customer sign-up flow, POS payment idempotency and permissions),
  Vitest for the admin dashboard; TypeScript strict typecheck in every workspace; Metro bundles for
  Android and web.
* End-to-end browser smoke runs (Playwright on the web builds against a live API): customer sign-up and
  booking; business check-in → start → complete → checkout → split payment; admin login, record
  subscription payment, audit log.

## Remaining work

| Item | Notes |
|---|---|
| File attachments | Salon logos and staff photos are done (local or S3 storage, business-app screen). Receipts/other attachments are not; the S3 driver has unit tests only and has not been run against a live S3/MinIO server in CI |
| Plan feature flags | plan `features` (memberships, campaigns…) are stored but not enforced; branch/staff limits are enforced |
| Business app coverage | covers sign-up, password reset, salon setup (services, barbers and their sign-ins, team members, hours, settings, commissions, loyalty, memberships, photos), dashboard, appointments, queue, customers, POS with refunds, reports, day close, expenses, commission payouts and a barber's own commission. Campaigns, inventory and adding branches are API-only |
| Customer app | reschedule from the app, notifications inbox screen, salon reviews list |
| Booking holds | table and cleanup job exist; no hold endpoints (bookings are atomic, so holds are an optimisation) |
| Loyalty points expiry | not implemented (rewards and memberships do expire) |
| Distributed rate limiting | throttler counters are in memory per instance; move to Redis storage before running several API replicas |
| Socket.IO scaling | add the Redis adapter or sticky sessions for more than one replica |
| Push outside the transaction | push sends happen in the dispatcher job (outbox), but SMS OTP sends happen in-request |
| iOS push via FCM | needs the Firebase iOS SDK in a development build (see DEPLOYMENT.md) |
| CI | no CI pipeline committed yet |
