# Entity Relationship Diagrams

Split by domain for readability. Every tenant entity also has `salon_id → salons` (omitted after the first
diagram). Column lists are abbreviated; see [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) and the migrations.

## Identity, tenancy and SaaS

```mermaid
erDiagram
  users ||--o{ user_sessions : has
  users ||--o{ user_salon_roles : "member of"
  roles ||--o{ user_salon_roles : grants
  roles ||--o{ role_permissions : has
  permissions ||--o{ role_permissions : in
  salons ||--o{ user_salon_roles : has
  salons ||--|| salon_settings : has
  salons ||--o{ branches : has
  salons ||--o{ salon_subscriptions : has
  subscription_plans ||--o{ salon_subscriptions : "plan of"
  salon_subscriptions ||--o{ platform_payments : "paid by"
  users ||--o{ platform_audit_logs : acts
  users {
    uuid id PK
    text phone_normalized UK
    uuid platform_role_id
  }
  salons {
    uuid id PK
    citext slug UK
    enum status
    uuid owner_user_id
  }
  user_salon_roles {
    uuid salon_id
    uuid user_id
    uuid role_id
    uuid branch_id "null = all branches"
  }
  salon_subscriptions {
    enum status
    timestamptz current_period_end
    jsonb plan_snapshot
  }
```

## Staff, services and scheduling

```mermaid
erDiagram
  branches ||--o{ branch_working_hours : opens
  branches ||--o{ staff : "current branch"
  staff ||--o{ staff_branch_history : "branch periods"
  staff ||--o{ staff_working_hours : works
  staff ||--o{ staff_time_off : off
  service_categories ||--o{ services : groups
  services ||--o{ branch_services : "price/duration per branch"
  services ||--o{ staff_services : "provided by"
  staff ||--o{ staff_services : provides
  staff ||--o{ appointments : serves
  customers ||--o{ appointments : books
  appointments ||--|{ appointment_items : contains
  services ||--o{ appointment_items : "snapshot of"
  appointments ||--o{ appointment_status_history : logs
  appointments ||--o{ appointment_reschedule_history : logs
  staff ||--o{ booking_holds : holds
  appointments {
    tstzrange time_range "EXCLUDE overlap per staff"
    enum status
    enum source
  }
  staff_branch_history {
    timestamptz started_at
    timestamptz ended_at "null = current (one open period)"
  }
```

## Customers

```mermaid
erDiagram
  salons ||--o{ customers : "local customers"
  customers ||--o{ customer_notes : has
  customers ||--|| customer_preferences : has
  customers ||--o{ customer_devices : "push tokens"
  customers ||--o{ customer_consents : "consent ledger"
  customers ||--o{ customer_sessions : "app sessions"
  customers {
    uuid salon_id
    text phone_normalized "UNIQUE per salon"
    text full_name
  }
```

## Walk-in queue

```mermaid
erDiagram
  branches ||--o{ queues : "one per business date"
  queues ||--o{ queue_entries : contains
  customers ||--o{ queue_entries : joins
  staff ||--o{ queue_entries : "requested / assigned"
  queue_entries ||--o{ queue_events : logs
  queue_entries {
    int ticket_number
    enum status
    enum assignment_type
    jsonb services_snapshot
    int estimated_wait_minutes
  }
```

## POS, inventory and expenses

```mermaid
erDiagram
  salons ||--|| invoice_sequences : "numbers (per salon)"
  invoices ||--|{ invoice_items : lines
  invoices ||--o{ payments : "split / partial"
  invoices ||--o{ refunds : refunds
  appointments |o--o| invoices : "checkout"
  queue_entries |o--o| invoices : "checkout"
  customers |o--o{ invoices : bills
  products ||--o{ branch_inventory : stock
  products ||--o{ inventory_transactions : moves
  invoice_items |o--o{ inventory_transactions : "sale / restock"
  branches ||--o{ expenses : spends
  invoices {
    text invoice_number "gapless, set at issue"
    enum status
    numeric total
    numeric amount_paid
    numeric amount_refunded
  }
  payments {
    enum method "cash/card/wallet/transfer"
    numeric amount
    text idempotency_key
  }
```

## Commissions

```mermaid
erDiagram
  commission_rules ||--o{ commission_transactions : "applied (snapshot)"
  invoice_items ||--o{ commission_transactions : earns
  refunds ||--o{ commission_transactions : reverses
  staff ||--o{ commission_transactions : earns
  commission_payouts ||--|{ commission_payout_items : includes
  commission_transactions ||--o| commission_payout_items : "paid in"
  commission_rules {
    uuid staff_id "null = any"
    uuid service_id "null = any"
    enum type "percentage / fixed"
    enum basis "before / after discount"
  }
```

## Loyalty and memberships

```mermaid
erDiagram
  salons ||--o| loyalty_programs : runs
  loyalty_programs ||--o{ rewards : offers
  customers ||--o{ loyalty_transactions : "points ledger"
  rewards ||--o{ reward_redemptions : redeemed
  customers ||--o{ reward_redemptions : redeems
  reward_redemptions |o--o| invoice_items : "applied on"
  membership_plans ||--|{ membership_plan_items : includes
  customers ||--o{ customer_memberships : holds
  membership_plans ||--o{ customer_memberships : "snapshot of"
  customer_memberships ||--o{ membership_usage : uses
  invoices ||--o| customer_memberships : "sold on"
```

## Marketing, notifications and system

```mermaid
erDiagram
  notification_templates ||--o{ notifications : renders
  notifications ||--o{ notification_logs : attempts
  marketing_campaigns ||--o{ campaign_recipients : targets
  customers ||--o{ campaign_recipients : receives
  appointments ||--o| reviews : "reviewed by"
  customers ||--o{ reviews : writes
  salons ||--o{ audit_logs : "salon audit"
  salons ||--o{ idempotency_keys : dedupes
```
