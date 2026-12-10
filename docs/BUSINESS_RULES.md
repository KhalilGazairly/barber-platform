# Business Rules

Rules are labelled `BR-<area>-<n>`. Each rule names where it is enforced:
**DB** (constraint/trigger/RLS), **API** (service layer), or both. When both,
the database is the final guarantee and the API gives a friendly error.

## Tenancy & identity

| ID | Rule | Enforced |
|---|---|---|
| BR-T-1 | Every tenant-owned row carries `salon_id`; rows are only visible when `app.salon_id` (transaction-local) equals it | DB (RLS) |
| BR-T-2 | A child row can only reference a parent in the **same** salon (composite FK `(salon_id, x_id) → parent(salon_id, id)`) | DB |
| BR-T-3 | `X-Salon-Id` from the client is never trusted: the API loads the caller's active `user_salon_roles` row for that salon before opening tenant context | API |
| BR-T-4 | A user has at most one role per salon, and may have different roles in different salons | DB unique + API |
| BR-T-5 | Platform admin routes use a separate guard (`SUPER_ADMIN` platform role) and never act as a salon member | API |
| BR-T-6 | Customers are local: `UNIQUE(salon_id, phone_normalized)`; customer tokens are bound to one salon | DB + API |
| BR-T-7 | Phone numbers are normalized to E.164 (`+20…` for Egyptian numbers, local `01x…` accepted) | API (shared `@barber/validation`) |

## Authentication

| ID | Rule | Enforced |
|---|---|---|
| BR-A-1 | Passwords hashed with argon2id; never returned | API |
| BR-A-2 | OTP codes stored as HMAC-SHA256 hashes; 5 min TTL; max 5 attempts; single use | API + DB columns |
| BR-A-3 | Access token (JWT, 15 min) + opaque refresh token (30 days) stored hashed | API |
| BR-A-4 | Refresh rotates the token; re-use of an already rotated token revokes the whole token family | API |
| BR-A-5 | Logout revokes the session; revoked sessions cannot refresh and their access tokens are rejected | API |
| BR-A-6 | 5 failed logins lock the account for 15 minutes | API |
| BR-A-7 | Auth endpoints are rate limited | API (throttler) |

## SaaS

| ID | Rule | Enforced |
|---|---|---|
| BR-S-1 | Registration atomically creates owner user, salon, first branch, settings, trial subscription, OWNER role | API (one DB transaction) |
| BR-S-2 | Salon status (active/suspended/closed) is independent from subscription status (trial/active/past_due/cancelled/expired) | DB (separate columns/tables) |
| BR-S-3 | At most one current subscription (`trial`,`active`,`past_due`) per salon | DB partial unique |
| BR-S-4 | Plan limits on branches and active staff are checked before creation | API |
| BR-S-5 | Expired trials are moved to `expired` by a scheduled job; expired/cancelled salons cannot create new bookings, queue entries or invoices (read access remains) | Job + API guard |
| BR-S-6 | Suspended or closed salons cannot be used by members or customers | API |

## Staff & services

| ID | Rule | Enforced |
|---|---|---|
| BR-C-1 | A barber belongs to exactly one active branch (`staff.branch_id`, not null) | DB |
| BR-C-2 | Branch history has no overlapping periods per staff and exactly one open period | DB exclusion + partial unique |
| BR-C-3 | Transfer closes the open history row, opens a new one, moves `staff.branch_id`, and clears working hours (they belonged to the old branch); past appointments keep their original `branch_id` | API (transaction) |
| BR-C-4 | Future active appointments block a transfer | API |
| BR-C-5 | A transfer moves the barber's sign-in (branch-scoped membership) to the new branch | API + test |
| BR-C-6 | Terminating a barber or unlinking their sign-in deactivates a BARBER membership; their commission history stays | API + test |
| BR-C-5 | Working periods within a day may not overlap; periods may cross midnight (end ≤ 2880 minutes) | DB exclusion + CHECK |
| BR-C-6 | Barber working hours must fall within branch working hours | API |
| BR-C-7 | Branch service price/duration override the service default when set; `is_available=false` hides the service in that branch | API |

## Booking

| ID | Rule | Enforced |
|---|---|---|
| BR-B-1 | A barber cannot have overlapping active (`pending`,`confirmed`,`checked_in`,`in_progress`) appointments | DB exclusion constraint on `tstzrange(starts_at, blocked_until)` |
| BR-B-2 | Duration = Σ service durations (branch override → staff custom → service default) + buffers (service buffer, else salon default buffer) | API |
| BR-B-3 | The whole booking must fit inside one branch working period and one barber working period of that local day | API |
| BR-B-4 | The barber must provide every selected service and be bookable/active in that branch | API |
| BR-B-5 | Barber time-off blocks overlapping slots | API |
| BR-B-6 | Booking notice: start ≥ now + min notice (customer app) and ≤ now + max advance days | API |
| BR-B-7 | Each appointment item snapshots service name, price and duration | DB columns + API |
| BR-B-8 | Cancelled appointments release the slot (excluded from the constraint); no-shows stay in history | DB |
| BR-B-9 | Concurrent requests: a per-barber advisory lock serialises booking attempts; the exclusion constraint is the final guarantee and a violation is returned as `409 SLOT_UNAVAILABLE` | API + DB |
| BR-B-10 | Status transitions: pending→confirmed; pending/confirmed→checked_in; **confirmed/checked_in→in_progress** (a confirmed customer may be started without a separate check-in); in_progress→completed; pending/confirmed/checked_in→cancelled; pending/confirmed→no_show (only after start time). Every change writes `appointment_status_history` | API |
| BR-B-11 | Reschedule re-runs all validations and writes `appointment_reschedule_history` | API |
| BR-B-12 | Customers may cancel only until `cancellation_notice_minutes` before start | API |

## Queue

| ID | Rule | Enforced |
|---|---|---|
| BR-Q-1 | One queue per branch per local day | DB unique |
| BR-Q-2 | A customer cannot have two active (`waiting`,`called`,`serving`) entries in the same queue | DB partial unique |
| BR-Q-3 | Ticket numbers are sequential per queue | DB unique + API lock |
| BR-Q-4 | Automatic assignment: active bookable barbers in the branch → working now → provide all requested services → not on time off → lowest expected workload (remaining minutes of current service + queued minutes + appointments in the next window); ties broken by fewest waiting entries, then name | API |
| BR-Q-5 | `requested_staff_id`, `assigned_staff_id` and `assignment_type` are preserved | DB columns |
| BR-Q-6 | Positions and ETAs are recalculated on join, call, start, complete, skip, cancel; changes are pushed over WebSocket and customers within the threshold get a "turn approaching" notification (deduplicated) | API |

## POS & finance

| ID | Rule | Enforced |
|---|---|---|
| BR-P-1 | Invoices: draft → issued → partially_paid → paid; draft/issued/partially_paid → voided only when no collected money remains (refund first); paid → partially_refunded → refunded. Voiding a draft still assigns it a number so the sequence stays gapless | API |
| BR-P-2 | Only draft invoices can be edited; issued invoice items are immutable | DB trigger + API |
| BR-P-3 | `0 ≤ amount_paid ≤ total`, `0 ≤ amount_refunded ≤ amount_paid` | DB CHECK |
| BR-P-4 | Payments are append-only; split payments = several payment rows; partial payments leave status `partially_paid` | DB grants + API |
| BR-P-5 | Refund amount ≤ refundable balance (`amount_paid − amount_refunded`) | API (row lock) + DB CHECK |
| BR-P-6 | Financial tables have no DELETE privilege for the application role | DB grants |
| BR-P-7 | Invoice item descriptions and prices are snapshots | DB columns |
| BR-P-8 | Payment and refund requests accept an idempotency key; repeats return the original result | DB unique + API |
| BR-P-9 | Product sales decrement branch inventory; stock cannot go negative | DB CHECK + API |
| BR-P-10 | Money uses NUMERIC(12,2); all arithmetic on the server with decimal arithmetic | DB + API |
| BR-P-11 | Day close per branch and Cairo day: expected cash = opening float (previous closing's kept float, or typed on the first closing) + cash payments − cash refunds − cash expenses − cash commission payouts; difference = counted − expected; deposited = counted − float kept | API + DB CHECK + test |
| BR-P-12 | One live closing per branch and day (partial unique index); a closing is voided with a reason, never deleted. Receptionists close; only owners/managers reopen | DB + API + test |
| BR-P-13 | Activity after a closing does not change the snapshot; the day shows `changed_since_close` until it is reopened and closed again | API + test |
| BR-P-14 | Expenses are recorded once per idempotency key, never for a future day, and voided with a reason (never deleted). The front desk may record but not void or browse the salon's spending; cash expenses of a branch come off that branch's expected drawer cash | DB unique + API |

## Commissions

| ID | Rule | Enforced |
|---|---|---|
| BR-M-1 | Rule priority: Barber+Service → Barber default → Service default (proposed D10) → Salon default; only rules effective on the invoice date | API |
| BR-M-2 | Active rules of the same scope cannot overlap in effective dates | DB exclusion |
| BR-M-3 | One `earning` transaction per invoice item | DB partial unique |
| BR-M-4 | Each transaction stores base amount, basis, type, rate and a JSON rule snapshot | DB columns |
| BR-M-5 | Refunds create proportional `reversal` transactions (one per refund per item) | DB unique + API |
| BR-M-6 | A commission transaction can be in at most one non-voided payout | DB partial unique |

## Loyalty & memberships

| ID | Rule | Enforced |
|---|---|---|
| BR-L-1 | Loyalty transactions are an immutable ledger (no UPDATE/DELETE privileges) | DB |
| BR-L-2 | Each ledger entry has a unique `source_key` (e.g. `earn:invoice:<id>`) so points are never awarded twice | DB unique |
| BR-L-3 | Balance never goes negative except through a system `reverse` entry | DB CHECK + API row lock |
| BR-L-4 | Points awarded only when the program is active and the invoice meets the minimum amount | API |
| BR-L-5 | Redemption deducts points and issues a single-use reward code; duplicate requests are idempotent | DB unique + API |
| BR-L-6 | Membership usage cannot exceed plan quantity for the service within the membership period; usage is append-only | API (row lock) + DB |

## Notifications & marketing

| ID | Rule | Enforced |
|---|---|---|
| BR-N-1 | Each notification has a `dedupe_key`; duplicates are ignored | DB unique |
| BR-N-2 | Marketing messages only go to customers whose latest consent for that channel is `granted=true` | API |
| BR-N-3 | Operational notifications respect `customer_preferences` operational toggles and are independent of marketing consent | API |

## Defaults chosen where the brief was silent

| ID | Default | Enforced |
|---|---|---|
| BR-D-1 | Commission base excludes VAT: the line amount (before or after discount, per rule) net of inclusive tax | API (`commission.engine.ts`, unit-tested) |
| BR-D-2 | Invoice numbers (`INV-000001`, per salon, gapless) are assigned when an invoice is issued — or voided as a draft | DB sequence row + API |
| BR-D-3 | An invoice whose total is zero becomes `paid` when issued | API |
| BR-D-4 | Memberships are sold as an invoice line and activate only when that invoice is fully paid. A refund does not cancel the membership automatically: staff cancel it explicitly (`POST /memberships/{id}/cancel`) | API |
| BR-D-5 | One live invoice per appointment and per queue entry; a repeated checkout returns the existing invoice | DB partial unique + API |
| BR-D-6 | Marketing campaigns use the push channel only; SMS is reserved for OTP and operational messages | API |
| BR-D-7 | Birthday greetings are marketing: they require the customer's latest push marketing consent | API (job) |
| BR-D-8 | New customer sign-up: a correct OTP for an unknown phone returns `NAME_REQUIRED` without consuming the code; the app sends the same code again with the name. Wrong codes never reveal whether the phone is a customer | API |
| BR-D-9 | Refunds of product lines do not restock automatically (stock is adjusted with an inventory adjustment) | API |
| BR-D-10 | Business dates (reports, queue day, availability) use the branch timezone, default Africa/Cairo (DST-aware) | API + apps |

