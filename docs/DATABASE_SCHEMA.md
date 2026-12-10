# Database Schema

PostgreSQL 16, **SQL-first migrations** in `apps/api/prisma/migrations` (applied with `prisma migrate deploy`).
`schema.prisma` is generated from the database (`pnpm --filter @barber/api db:pull`) and is never edited by hand.
Relationships are drawn in [ERD.md](ERD.md).

## Conventions

* `uuid` primary keys (`gen_random_uuid()`), `timestamptz` everywhere, `created_at` / `updated_at` (trigger `set_updated_at`).
* Money: `numeric(12,2)`; currency EGP. Phone numbers stored normalised to E.164 (`phone_normalized`, CHECK `^\+[1-9][0-9]{7,14}$`).
* Every tenant table carries `salon_id` and composite `UNIQUE (salon_id, id)` keys; child tables reference
  `(salon_id, parent_id)` so a row can never point to another salon's parent.
* Soft deletion (`deleted_at`, `status`, `is_active`) for master data; **financial and history tables are
  append-only** — a trigger (`forbid_mutation`) rejects UPDATE/DELETE.
* Business ids from the client are re-checked against `salon_id` in every query *and* by RLS.

## Roles and row-level security

| DB role | Used by | Rights |
|---|---|---|
| `barber_owner` | migrations | owns the schema objects; not a superuser |
| `app_runtime` | group role (NOLOGIN) | `SELECT/INSERT/UPDATE` on tables, `DELETE` only on a few non-financial link tables; **no BYPASSRLS** |
| `barber_app` | the API at runtime (`DATABASE_URL`) | login role, member of `app_runtime`, NOBYPASSRLS |

Roles are created by `infrastructure/postgres/init-roles.sh` (passwords from the environment).

RLS is enabled on every tenant table with `salon_id = app_current_salon_id()` for reads and writes; the runtime role does not own any table, so the policies always apply to it.
Context functions read transaction-local settings: `app_current_salon_id()`, `app_current_user_id()`,
`app_current_customer_id()`, `app_is_platform_admin()`. Platform admins see only SaaS tables (salons,
subscriptions, platform payments) and aggregate counts. Public discovery goes through
`SECURITY DEFINER` functions (`public_salon_directory`, `public_salon_is_open`) that expose only public columns.

## Tables by migration

| Migration | Tables |
|---|---|
| 01 foundation | extensions (`citext`, `btree_gist`), enums, helper functions |
| 02 identity & tenancy | `roles`, `permissions`, `role_permissions`, `users`, `user_sessions`, `otp_verifications`, `salons`, `branches`, `salon_settings`, `user_salon_roles`, `subscription_plans`, `salon_subscriptions`, `platform_payments` |
| 03 staff & services | `branch_working_hours`, `staff`, `staff_branch_history`, `staff_working_hours`, `staff_time_off`, `service_categories`, `services`, `branch_services`, `staff_services` |
| 04 customers | `customers`, `customer_notes`, `customer_preferences`, `customer_devices`, `customer_consents`, `customer_sessions`, `customer_otp_verifications` |
| 05 appointments | `appointments`, `appointment_items`, `appointment_status_history`, `appointment_reschedule_history`, `booking_holds` |
| 06 queue | `queues`, `queue_entries`, `queue_events` |
| 07 POS & finance | `invoice_sequences`, `products`, `branch_inventory`, `invoices`, `invoice_items`, `payments`, `refunds`, `inventory_transactions`, `expenses` |
| 08 commissions | `commission_rules`, `commission_transactions`, `commission_payouts`, `commission_payout_items` |
| 09 loyalty & memberships | `loyalty_programs`, `rewards`, `reward_redemptions`, `loyalty_transactions`, `membership_plans`, `membership_plan_items`, `customer_memberships`, `membership_usage` |
| 10 marketing & system | `notification_templates`, `notifications`, `notification_logs`, `marketing_campaigns`, `campaign_recipients`, `reviews`, `audit_logs`, `platform_audit_logs`, `idempotency_keys`, `file_uploads`, `webhook_events` |
| 11 RLS & grants | policies, `app_runtime` grants, job helper functions |
| 12 reference data | roles and permission matrix (OWNER, MANAGER, RECEPTIONIST, BARBER), subscription plans (starter / pro / business, 14-day trial), default notification templates (ar/en) |
| 13 Day close | `cash_closings` (snapshot per branch and business day; partial unique index on live rows; RLS; permissions `cash.close`, `cash.reopen`) |
| 14 Expenses from the app | `expenses.idempotency_key` (unique per salon), index on branch and date; permission `expenses.void` (owner, manager); receptionists get `expenses.manage` |

## Integrity rules enforced by the database

| Rule | Constraint |
|---|---|
| Customers are local to a salon (decision #1) | `customers UNIQUE (salon_id, phone_normalized)` |
| One active branch per barber, history kept (decision #3) | `staff_branch_history`: exclusion constraint on `tstzrange(started_at, ended_at)` per staff + unique open period |
| No double booking | `appointments_no_overlap EXCLUDE USING gist (staff_id WITH =, time_range WITH &&)` for active statuses |
| Working hours don't overlap | exclusion constraints on branch and staff hours per weekday |
| One active queue entry per customer; one serving customer per barber | partial unique indexes `uq_queue_active_customer`, `uq_queue_staff_serving` |
| One current subscription per salon; one default trial plan | partial unique indexes |
| One live invoice per appointment / queue entry | `uq_invoice_appointment`, `uq_invoice_queue_entry` (excluding voided) |
| Invoice lines change only while draft | trigger `invoice_items_only_in_draft` |
| Commission rules don't overlap in time for the same scope | exclusion constraint `commission_rules_no_overlap` |
| One earning per invoice line, one reversal per refund line | `uq_commission_earning`, `uq_commission_reversal` |
| A commission line is paid out once | `uq_payout_item_txn` (excluding voided payouts) |
| A reward code is used on one invoice line | `uq_invoice_item_redemption` |
| Immutable ledgers | `forbid_mutation` triggers on payments, refunds, inventory, commission and loyalty transactions, membership usage, consents, appointment/queue history, audit logs |
| Settings ranges | CHECKs (slot interval ∈ {5,10,15,20,30,60}, tax 0–100 %, notice ≥ 0, …) |

## Snapshots

Prices, durations, names, commission rules, plan terms and reward definitions are copied into the
transaction rows that use them (`appointment_items.*_snapshot`, `queue_entries.services_snapshot`,
`invoice_items`, `commission_transactions.rule_snapshot`, `salon_subscriptions.plan_snapshot`,
`customer_memberships.plan_snapshot`, `reward_redemptions.reward_snapshot`), so later catalogue changes
never alter history.

## Derived values

* Loyalty balance = `SUM(points)` of `loyalty_transactions` (no stored balance to drift).
* Invoice totals are recalculated from lines inside the locking transaction; `balance_due` and
  `refundable` are derived when read.
