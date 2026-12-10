# API Specification

REST API, base path **`/api/v1`**. The OpenAPI document generated from the code is the
source of truth: **`/api/docs`** (Swagger UI) and **`/api/docs-json`**, both enabled outside production.
This file summarises the conventions and lists every endpoint (generated from that document).

## Conventions

| Topic | Rule |
|---|---|
| Envelope | Success: `{ "data": …, "meta"?: { page, page_size, total, summary? } }`. Error: `{ "error": { code, message, details?, request_id } }` |
| Auth (business) | `Authorization: Bearer <access JWT>` + `X-Salon-Id: <uuid>` for salon-scoped routes. The salon id is a *selection*: the API checks the user's active membership and loads role, permissions and branch from the database. Tenant ids in bodies are never trusted. |
| Auth (customer) | Customer JWT (separate secret, `aud=customer`) bound to one salon; no `X-Salon-Id`. |
| Tokens | Access JWT 15 min; opaque refresh tokens rotate on every use, reuse revokes the whole family (`TOKEN_REUSED`). |
| Permissions | Route guards check permission codes (e.g. `pos.manage`, `queue.serve`); branch-scoped roles are limited to their branch. |
| Subscription | Write routes that run the business (`POST /invoices`, bookings, …) answer **402 `SUBSCRIPTION_INACTIVE`** when the salon's trial/subscription has lapsed. |
| Validation | Zod schemas from `@barber/validation` (shared with the apps). 400 `VALIDATION_FAILED` with field details. |
| Money | Decimal strings with 2 places (`"150.00"`), currency EGP. |
| Time | ISO-8601 instants (UTC on the wire); business dates (`YYYY-MM-DD`) are in the branch timezone (Africa/Cairo). |
| Idempotency | `idempotency_key` on payments, refunds, reward redemptions, membership usage and commission payouts. A replay returns the original result; the same key with different parameters → 409 `IDEMPOTENCY_CONFLICT`. |
| Pagination | `page` (1-based) and `page_size` (max 100). |
| Language | `Accept-Language: ar|en` selects message language; Arabic is the default. |
| Rate limits | OTP: 1 per 60 s and 5 per hour per phone; login and OTP verification are throttled per IP. |
| Realtime | Socket.IO namespace **`/queue`**. Staff: `auth: { token, salon_id }` → `subscribe_branch {branch_id}` → `queue.updated`. Customers: `auth: { customer_token }` → `subscribe_entry {entry_id}` → `queue.entry.updated`, `queue.updated`. Events carry ids only; clients refetch over REST. |

### Common error codes

`VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INVALID_CREDENTIALS`,
`ACCOUNT_LOCKED`, `OTP_INVALID`, `OTP_EXPIRED`, `OTP_TOO_MANY_ATTEMPTS`, `OTP_RESEND_TOO_SOON`, `TOKEN_REUSED`,
`SALON_CONTEXT_REQUIRED`, `SALON_INACTIVE`, `SUBSCRIPTION_INACTIVE`, `PLAN_LIMIT_REACHED`, `SLOT_UNAVAILABLE`,
`OUTSIDE_WORKING_HOURS`, `SERVICE_NOT_PROVIDED`, `BOOKING_NOTICE_VIOLATION`, `INVALID_STATUS_TRANSITION`,
`DUPLICATE_QUEUE_ENTRY`, `NO_ELIGIBLE_BARBER`, `QUEUE_CLOSED`, `INVOICE_NOT_EDITABLE`, `PAYMENT_EXCEEDS_BALANCE`,
`REFUND_EXCEEDS_BALANCE`, `INSUFFICIENT_STOCK`, `INSUFFICIENT_POINTS`, `MEMBERSHIP_LIMIT_REACHED`, `IDEMPOTENCY_CONFLICT`,
`INVALID_IMAGE` (422), `FILE_TOO_LARGE` (413)
(plus `NAME_REQUIRED` from customer sign-up). Defined in `packages/shared-types/src/api.ts`.

## Endpoints


### Health

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | List / read health |

### Business auth

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/send-otp` | Send an OTP by SMS (register, login, reset_password, verify_phone) |
| POST | `/auth/verify-otp` | Verify an OTP. purpose=login returns tokens; register/reset_password return a phone verification token |
| POST | `/auth/login` | Login with phone and password |
| POST | `/auth/refresh` | Rotate the refresh token and get a new access token |
| POST | `/auth/reset-password` | Reset password using a reset_password phone verification token |
| POST | `/auth/logout` | Revoke the current session and its refresh token family |
| GET | `/auth/me` | Current user and salon memberships |
| POST | `/auth/register` | Self registration: owner account + salon + first branch + settings + trial |

### Salon & settings

| Method | Path | Purpose |
|---|---|---|
| POST | `/salons` | Create an additional salon owned by the current user |
| GET | `/salons/current` | List / read current |
| PATCH | `/salons/current` | Update the current salon |
| PUT | `/salons/current/logo` | Upload the salon logo (multipart field `file`; JPEG/PNG/WebP/HEIC ≤ 5 MB → 512 px WebP, metadata stripped). Returns `{ logo_url }` |
| DELETE | `/salons/current/logo` | Remove the salon logo |
| GET | `/salons/current/settings` | List / read settings |
| PATCH | `/salons/current/settings` | Update settings |
| GET | `/salons/current/members` | List / read members |
| POST | `/salons/current/members` | Add a member (manager, receptionist, barber) by phone |
| PATCH | `/salons/current/members/{id}` | Update member |

### Branches

| Method | Path | Purpose |
|---|---|---|
| GET | `/branches` | List / read branches |
| POST | `/branches` | Create branches |
| GET | `/branches/{id}` | Get one branch |
| PATCH | `/branches/{id}` | Update branch |

### Subscription (salon side)

| Method | Path | Purpose |
|---|---|---|
| POST | `/platform/salons/register` | Alias of POST /auth/register (salon self registration) |
| GET | `/platform/plans` | Active subscription plans |
| GET | `/platform/subscriptions/current` | List / read current |
| POST | `/platform/subscriptions` | Choose / change the subscription plan |
| POST | `/platform/subscriptions/cancel` | Create cancel |
| GET | `/platform/payments` | Payments this salon made to the platform |

### Staff

| Method | Path | Purpose |
|---|---|---|
| GET | `/staff` | List / read staff |
| POST | `/staff` | Create staff |
| GET | `/staff/{id}` | Get one staff |
| PATCH | `/staff/{id}` | Update staff |
| PUT | `/staff/{id}/photo` | Upload a staff photo (multipart field `file`, same rules; 512×512 face-aware crop). Returns `{ photo_url }` |
| DELETE | `/staff/{id}/photo` | Remove the staff photo |
| POST | `/staff/{id}/transfer` | Transfer a barber to another branch history kept |
| GET | `/staff/{id}/account` | The barber's sign-in: `{ user_id, member_id, role, is_active, phone, last_login_at }` or `null` (`staff.manage`) |
| POST | `/staff/{id}/account` | Create or link the barber's sign-in `{ phone, temporary_password? }` (`staff.manage` + `members.manage`). A new phone becomes a BARBER member scoped to the barber's branch and gets a temporary password (returned once, never logged); an existing member keeps their role. 409 if the barber or the phone is already linked, 422 if terminated |
| DELETE | `/staff/{id}/account` | Unlink the sign-in and deactivate a BARBER membership; earnings and history stay. You cannot unlink yourself |
| GET | `/staff/{id}/schedule` | List / read schedule |
| PUT | `/staff/{id}/working-hours` | Replace working hours |
| PUT | `/staff/{id}/services` | Update service |
| POST | `/staff/{id}/time-off` | Add time off |

### Services

| Method | Path | Purpose |
|---|---|---|
| GET | `/services` | List / read services |
| POST | `/services` | Create services |
| PATCH | `/services/{id}` | Update service |
| GET | `/service-categories` | List / read service categories |
| POST | `/service-categories` | Create service categories |
| PUT | `/branches/{id}/services` | Update service |

### Customers (business side)

| Method | Path | Purpose |
|---|---|---|
| GET | `/customers` | List / read customers |
| POST | `/customers` | Create customers |
| GET | `/customers/{id}` | Get one customer |
| PATCH | `/customers/{id}` | Update customer |
| PUT | `/customers/{id}/consents` | Set marketing consents (append-only history) |
| GET | `/customers/{id}/visits` | List / read visits |
| GET | `/customers/{id}/invoices` | List / read invoices |
| GET | `/customers/{id}/loyalty` | List / read loyalty |
| POST | `/customers/{id}/notes` | Add a customer note |

### Appointments

| Method | Path | Purpose |
|---|---|---|
| GET | `/appointments/availability` | Free slots for a branch, date and services (optionally one barber) |
| GET | `/appointments` | List / read appointments |
| POST | `/appointments` | Create appointments |
| GET | `/appointments/{id}` | Get one appointment |
| PATCH | `/appointments/{id}` | Reschedule / reassign / edit notes |
| POST | `/appointments/{id}/confirm` | Confirm appointment |
| POST | `/appointments/{id}/check-in` | Check in appointment |
| POST | `/appointments/{id}/start` | Start appointment |
| POST | `/appointments/{id}/complete` | Complete appointment |
| POST | `/appointments/{id}/cancel` | Cancel appointment |
| POST | `/appointments/{id}/no-show` | Mark no-show (after start time) |

### Walk-in queue (business)

| Method | Path | Purpose |
|---|---|---|
| GET | `/queues/current` | Today's queue of a branch with active entries |
| PATCH | `/queues/{id}` | Open / pause / close the queue or change its assignment mode |
| POST | `/queues/entries` | Add a walk-in (existing customer or guest) — customer choice or automatic assignment |
| GET | `/queues/entries/{id}` | Get one queue entry with its event history |
| POST | `/queues/entries/{id}/assign` | Assign / reassign a barber |
| POST | `/queues/entries/{id}/call` | Call queue entry |
| POST | `/queues/entries/{id}/start` | Start queue entry |
| POST | `/queues/entries/{id}/complete` | Complete queue entry |
| POST | `/queues/entries/{id}/skip` | Skip queue entry |
| POST | `/queues/entries/{id}/cancel` | Cancel queue entry |

### POS: invoices, payments, refunds

| Method | Path | Purpose |
|---|---|---|
| POST | `/customers/{id}/memberships` | Sell a membership: issues an invoice; the membership activates when it is paid |
| GET | `/invoices` | List / read invoices |
| POST | `/invoices` | Create a draft invoice optionally from an appointment or queue entry |
| POST | `/appointments/{id}/checkout` | Checkout: draft invoice from an appointment |
| GET | `/invoices/{id}` | Get one invoice |
| POST | `/invoices/{id}/items` | Add items to a draft invoice |
| DELETE | `/invoices/{id}/items/{itemId}` | Remove item |
| POST | `/invoices/{id}/apply-reward` | Apply a redeemed reward code to a draft |
| POST | `/invoices/{id}/issue` | Issue: assigns the invoice number, locks items and moves stock |
| POST | `/invoices/{id}/payments` | Record an onsite payment (split/partial supported) |
| POST | `/invoices/{id}/refunds` | Refund (full or partial; reverses commissions and loyalty proportionally) |
| POST | `/invoices/{id}/void` | Void a draft or issued, unpaid invoice (restores stock) |
| GET | `/payments` | List / read payments |

### Inventory

| Method | Path | Purpose |
|---|---|---|
| GET | `/products` | List / read products |
| POST | `/products` | Create products |
| PATCH | `/products/{id}` | Update product |
| GET | `/inventory` | List / read inventory |
| POST | `/inventory/adjustments` | Create adjustments |

### Expenses

| Method | Path | Purpose |
|---|---|---|
| GET | `/expenses` | List expenses for `from`/`to` (Cairo dates) with `include_voided`; `meta.summary` has the live total, `by_category` and `by_method`. Rows carry `recorded_by_name`. With `expenses.manage` but not `expenses.read` (the front desk) only the caller's own entries are listed (`expenses.read` or `expenses.manage`) |
| POST | `/expenses` | Record an expense (`idempotency_key` optional: a replay returns the same row, the key with different values is 409 `IDEMPOTENCY_CONFLICT`); future dates 422; branch members record for their branch (`expenses.manage`) |
| POST | `/expenses/{id}/void` | Void with a reason, never delete; 422 if already voided (`expenses.void`) |

### Commissions

| Method | Path | Purpose |
|---|---|---|
| GET | `/commission-rules` | List / read commission rules |
| POST | `/commission-rules` | Create a rule (barber+service, barber, service or salon default) |
| PATCH | `/commission-rules/{id}` | End or deactivate a rule |
| GET | `/commissions/summary` | Per-barber commission for `from`/`to` (Cairo dates): earned, reversed, net, paid out, unpaid; branch-scoped for branch members (`commissions.read`) |
| GET | `/staff/{id}/commissions` | List / read commissions |
| GET | `/commission-payouts` | List / read commission payouts |
| POST | `/commission-payouts` | Settle all unpaid commission of a barber for a period |
| POST | `/commission-payouts/{id}/void` | Void commission payout |

### Loyalty & memberships (business)

| Method | Path | Purpose |
|---|---|---|
| GET | `/loyalty/program` | List / read program |
| PUT | `/loyalty/program` | Update program |
| GET | `/loyalty/rewards` | List / read rewards |
| POST | `/loyalty/rewards` | Create rewards |
| PATCH | `/loyalty/rewards/{id}` | Update reward |
| POST | `/loyalty/redeem` | Redeem points for a reward code |
| POST | `/loyalty/adjust` | Create adjust |
| GET | `/memberships/plans` | List / read plans |
| POST | `/memberships/plans` | Create plans |
| PATCH | `/memberships/plans/{id}` | Update plan |
| GET | `/customers/{id}/memberships` | List / read memberships |
| POST | `/memberships/{id}/use` | Record membership usage idempotent |
| POST | `/memberships/{id}/cancel` | Cancel membership |

### Campaigns & reviews

| Method | Path | Purpose |
|---|---|---|
| GET | `/campaigns` | List / read campaigns |
| POST | `/campaigns` | Create campaigns |
| POST | `/campaigns/preview` | Audience size and how many have marketing consent |
| GET | `/campaigns/{id}` | Get one campaign |
| POST | `/campaigns/{id}/send` | Schedule (or send now); only consenting customers receive it |
| POST | `/campaigns/{id}/cancel` | Cancel campaign |
| GET | `/reviews` | List / read reviews |
| POST | `/reviews/{id}/reply` | Reply to a review |
| PATCH | `/reviews/{id}` | Update review |

### Reports

| Method | Path | Purpose |
|---|---|---|
| GET | `/reports/dashboard` | Today's KPIs (sales, collections, appointments, queue, top services) |
| GET | `/reports/sales` | Daily sales, collections by method, refunds, expenses, commissions and profit |
| GET | `/reports/staff-performance` | List / read staff performance |
| GET | `/reports/services` | List / read services |
| GET | `/reports/customers` | List / read customers |
| GET | `/cash-closings/preview` | A branch day's drawer: opening float (the previous closing's kept float), cash in, cash refunds, cash expenses, cash commission payouts, expected cash; collections and refunds by method; open and draft invoices; the day's closing and `changed_since_close` (`cash.close` or `reports.read`). Query `branch_id?`, `date?` (Cairo day, default today) |
| GET | `/cash-closings` | Closings of a branch, newest first, voided ones included |
| POST | `/cash-closings` | Close a day `{ business_date, counted_cash, float_kept, opening_float?, notes?, idempotency_key? }` (`cash.close`). One live closing per branch and day (409 `DAY_ALREADY_CLOSED`); future days → 422 |
| POST | `/cash-closings/{id}/void` | Void a closing with a reason so the day can be closed again (`cash.reopen`) |

### Public directory (no auth)

| Method | Path | Purpose |
|---|---|---|
| GET | `/public/salons` | Salon directory (active, listed, subscribed salons) |
| GET | `/public/salons/{id}` | Get one salon |
| GET | `/public/salons/{id}/services` | List / read services |
| GET | `/public/salons/{id}/staff` | List / read staff |
| GET | `/public/salons/{id}/availability` | List / read availability |

### Customer app: auth, profile, booking

| Method | Path | Purpose |
|---|---|---|
| POST | `/customer/auth/send-otp` | Create send otp |
| POST | `/customer/auth/verify-otp` | Login/register as a customer of ONE salon; returns salon-bound tokens |
| POST | `/customer/auth/refresh` | Create refresh |
| POST | `/customer/auth/logout` | Create logout |
| GET | `/customer/me` | List / read me |
| PATCH | `/customer/me` | Update my profile |
| PUT | `/customer/me/consents` | Set marketing consents (append-only history) |
| POST | `/customer/devices` | Create devices |
| GET | `/customer/notifications` | List / read notifications |
| GET | `/customer/loyalty` | List / read loyalty |
| GET | `/customer/availability` | List / read availability |
| GET | `/customer/appointments` | List / read appointments |
| POST | `/customer/appointments` | Create appointments |
| GET | `/customer/appointments/{id}` | Get one appointment |
| PATCH | `/customer/appointments/{id}` | Update appointment |
| POST | `/customer/appointments/{id}/cancel` | Cancel appointment |

### Customer app: queue, loyalty, reviews

| Method | Path | Purpose |
|---|---|---|
| POST | `/customer/queue` | Join the walk-in queue of a branch |
| GET | `/customer/queue` | My active queue entries with position and ETA |
| GET | `/customer/queue/{id}` | My queue ticket (position, ETA) |
| POST | `/customer/queue/{id}/cancel` | Cancel queue entry |
| GET | `/customer/loyalty/rewards` | List / read rewards |
| POST | `/customer/loyalty/redeem` | Create redeem |
| GET | `/customer/memberships` | List / read memberships |
| POST | `/customer/appointments/{id}/review` | Review a completed appointment |
| GET | `/public/salons/{id}/reviews` | List / read reviews |

### Platform admin

| Method | Path | Purpose |
|---|---|---|
| GET | `/platform/admin/overview` | List / read overview |
| GET | `/platform/admin/salons` | List / read salons |
| PATCH | `/platform/admin/salons/{id}/status` | Update status |
| GET | `/platform/admin/plans` | List / read plans |
| POST | `/platform/admin/plans` | Create plans |
| GET | `/platform/admin/subscriptions` | List / read subscriptions |
| GET | `/platform/admin/payments` | List / read payments |
| POST | `/platform/admin/payments` | Create payments |
| GET | `/platform/admin/users` | List / read users |
| GET | `/platform/admin/audit-logs` | List / read audit logs |

_167 operations._
