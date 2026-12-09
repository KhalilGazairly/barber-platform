# Product Requirements Document — Barber Management Platform

| Item | Value |
|---|---|
| Product type | Multi-tenant SaaS |
| Market | Egypt (EG) |
| Languages | Arabic (default, RTL), English (LTR) |
| Currency | EGP |
| Timezone | Africa/Cairo (all timestamps stored in UTC) |
| Interfaces | Business mobile app, Customer mobile app, Platform admin dashboard |

## 1. Problem

Independent barber shops in Egypt run bookings on WhatsApp and paper, take
walk-ins in an informal queue, track cash in notebooks, and calculate barber
commissions by hand at the end of the week. They lose revenue to no-shows,
double bookings and disputes about commissions, and have no way to bring
customers back.

## 2. Goals

1. Let a shop owner self-register and be operational in under 10 minutes.
2. Make double booking of a barber impossible, even under concurrent requests.
3. Unify appointments and walk-ins (queue) for the same barbers.
4. Make every payment, refund, commission and loyalty point auditable.
5. Strict data isolation between salons — a customer of Salon A is invisible to Salon B.

Non-goals for V1: online card payments for bookings (payments are on-site),
marketplace ranking/ads, payroll beyond commissions, multi-country tax.

## 3. Personas

| Persona | Interface | Main jobs |
|---|---|---|
| Owner | Business app | Set up salon, branches, staff, prices, commissions; view reports; manage subscription |
| Manager | Business app | Run a branch: schedule, queue, POS, staff hours |
| Receptionist | Business app | Book, check in, run the queue, take payments |
| Barber | Business app | See own schedule & queue, start/complete services, see own commissions |
| Customer | Customer app | Find a salon, book, join queue, track turn, loyalty, memberships, reviews |
| Super admin | Admin dashboard | Manage salons, plans, subscriptions, platform payments, audit |

## 4. Approved product decisions (final)

| # | Decision | Value | Consequence |
|---|---|---|---|
| 1 | Customer accounts | **LOCAL** | Each salon owns its customers. `UNIQUE(salon_id, phone_normalized)`. The same phone may be a customer of several salons with independent history, notes, points and memberships. Customer sessions are per salon. |
| 2 | Booking payments | **ONSITE** | No online payment at booking. POS collects cash / card / mobile wallet / bank transfer, split and partial payments. |
| 3 | Barber employment | **SINGLE BRANCH** | `staff.branch_id` is the one active branch; transfers close a history row and open another. |
| 4 | Queue | **BOTH** | Customer may pick a barber or ask for automatic assignment. |
| 5 | Commission | **CONFIGURABLE** | Per barber / service, percentage or fixed, before or after discount, with effective dates and snapshots. |
| 6 | Salon registration | **SELF REGISTRATION** | Creates owner user, salon, first branch, settings, trial subscription in one transaction. |

## 5. Feature scope

### 5.1 Business app
Dashboard · Appointments calendar · Smart queue · POS · Customers/CRM ·
Staff · Services · Branches · Commissions · Loyalty · Memberships · Reports ·
Notifications · Salon settings. Navigation: Home, Appointments, Queue, Customers, More.
Role-based: every screen and action is gated by a permission, and the API
enforces the same permission.

### 5.2 Customer app
Register/login (phone + OTP, per salon) · Salon directory & profile · Services ·
Barbers · Available slots · Book / cancel / reschedule · Join queue · Track
position & ETA · History · Profile · Loyalty points & rewards · Memberships ·
Push notifications · Reviews. Navigation: Home, Explore, Bookings, Loyalty, Profile.

### 5.3 Platform admin dashboard
Overview · Salons (suspend / reactivate / close) · Subscription plans ·
Subscriptions · Platform payments (manually recorded) · Platform users ·
Platform audit logs · Settings. Runs on a separate route namespace
(`/api/v1/platform/admin/*`) and requires the platform `SUPER_ADMIN` role;
it never uses salon tenant context for writes to salon business data.

## 6. Decisions that were missing — proposed defaults

These were not specified. Each is implemented as a **configurable default**
(usually in `salon_settings`) so it can be changed without code changes.
They need product sign-off.

| # | Topic | Proposed default | Where configured |
|---|---|---|---|
| D1 | Trial length | 14 days on the plan flagged `is_default_trial` | `subscription_plans.trial_days` |
| D2 | Behaviour when trial/subscription expires | Salon becomes **read-only for new bookings/invoices** (status `expired`); data stays accessible; salon status is NOT changed | Subscription guard |
| D3 | Tax | VAT disabled by default; when enabled default 14% (Egypt standard VAT), prices **include** tax | `salon_settings.tax_*` |
| D4 | Booking notice | Min 30 min before start; max 30 days ahead | `salon_settings` |
| D5 | Slot granularity | 15 minutes | `salon_settings.booking_slot_interval_minutes` |
| D6 | Customer cancellation | Allowed until 60 min before start; staff can always cancel | `salon_settings.cancellation_notice_minutes` |
| D7 | Booking confirmation | Customer-app bookings auto-confirmed | `salon_settings.auto_confirm_bookings` |
| D8 | Overnight hours | Working periods may cross midnight (common in Egypt: open 14:00–02:00). Stored as minutes from local midnight, end up to 2880 | `branch_working_hours`, `staff_working_hours` |
| D9 | Appointment ↔ barber | One appointment = one barber; multiple services run sequentially | Appointment engine |
| D10 | Commission rule priority | Approved order kept (Barber+Service → Barber default → Salon default). A **service-only rule** ("any barber doing service X") is inserted between Barber default and Salon default. Needs sign-off. | `commission_rules` |
| D11 | Commission accrual | When an invoice becomes fully **paid**; proportionally reversed on refunds | Commissions module |
| D12 | Loyalty accrual | When an invoice becomes fully paid; proportional reversal on refund; reversal may make the balance negative (the only allowed negative) | Loyalty module |
| D13 | Queue "turn approaching" | Notify when 2 or fewer people are ahead | `salon_settings.queue_turn_approaching_threshold` |
| D14 | OTP | 6 digits, 5 min TTL, 5 attempts, 60 s resend cool-down, max 5 sends/hour per phone | Auth config |
| D15 | Passwords | Min 8 chars, argon2id | Auth |
| D16 | SMS provider | Provider interface; `console` driver allowed only when `NODE_ENV != production`. A real Egyptian SMS gateway must be configured before production. | `SMS_DRIVER` |
| D17 | Platform payments | Recorded manually by super admin (bank transfer / cash / wallet). No payment gateway in V1 (no fake integrations). | Platform module |
| D18 | Inventory | Stock cannot go below zero; sale of a tracked product fails if out of stock | `branch_inventory` CHECK |
| D19 | Invoice numbering | Per salon, gap-free sequence `INV-000001` assigned at issue | `invoice_sequences` |
| D20 | API JSON casing | `snake_case` everywhere, matching the database | All APIs |

## 7. Success metrics
- 0 double bookings (enforced by DB constraint).
- Registration → first booking < 10 minutes.
- Daily cash reconciliation possible from the POS report alone.

## 8. Release plan
See `IMPLEMENTATION_PLAN.md` (13 phases).
