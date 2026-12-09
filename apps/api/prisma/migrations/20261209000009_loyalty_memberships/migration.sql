-- =====================================================================
-- 0009 Module I: Loyalty & Memberships
-- =====================================================================
CREATE TYPE loyalty_earn_type        AS ENUM ('per_visit', 'per_amount', 'stamps');
CREATE TYPE loyalty_txn_type         AS ENUM ('earn', 'redeem', 'reverse', 'adjust', 'expire');
CREATE TYPE reward_type              AS ENUM ('free_service', 'discount_amount', 'discount_percent');
CREATE TYPE reward_redemption_status AS ENUM ('issued', 'applied', 'cancelled', 'expired');
CREATE TYPE membership_billing_type  AS ENUM ('one_time', 'monthly');
CREATE TYPE customer_membership_status AS ENUM ('active', 'expired', 'cancelled');

CREATE TABLE loyalty_programs (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id               uuid NOT NULL UNIQUE REFERENCES salons(id),
  is_active              boolean NOT NULL DEFAULT false,
  earn_type              loyalty_earn_type NOT NULL DEFAULT 'per_amount',
  points_per_visit       integer NOT NULL DEFAULT 0 CHECK (points_per_visit >= 0),
  points_per_amount_unit integer NOT NULL DEFAULT 1 CHECK (points_per_amount_unit >= 0),
  amount_unit            numeric(12,2) NOT NULL DEFAULT 10 CHECK (amount_unit > 0),
  stamps_required        integer CHECK (stamps_required > 0),
  min_invoice_amount     numeric(12,2) NOT NULL DEFAULT 0 CHECK (min_invoice_amount >= 0),
  points_expiry_days     integer CHECK (points_expiry_days > 0),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id)
);
CREATE TRIGGER trg_loyalty_programs_updated BEFORE UPDATE ON loyalty_programs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE rewards (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id       uuid NOT NULL REFERENCES salons(id),
  name_ar        text NOT NULL,
  name_en        text,
  description    text,
  reward_type    reward_type NOT NULL,
  points_cost    integer NOT NULL CHECK (points_cost > 0),
  service_id     uuid,
  discount_value numeric(12,2),
  valid_days     integer NOT NULL DEFAULT 30 CHECK (valid_days > 0),
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id),
  CHECK ((reward_type = 'free_service') = (service_id IS NOT NULL)),
  CHECK (reward_type = 'free_service' OR discount_value > 0),
  CHECK (reward_type <> 'discount_percent' OR discount_value <= 100)
);
CREATE TRIGGER trg_rewards_updated BEFORE UPDATE ON rewards FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE reward_redemptions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id),
  customer_id     uuid NOT NULL,
  reward_id       uuid NOT NULL,
  code            text NOT NULL,
  points_spent    integer NOT NULL CHECK (points_spent > 0),
  reward_snapshot jsonb NOT NULL,
  status          reward_redemption_status NOT NULL DEFAULT 'issued',
  invoice_id      uuid,
  idempotency_key text,
  expires_at      timestamptz NOT NULL,
  applied_at      timestamptz,
  cancelled_at    timestamptz,
  created_by_user_id uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, code),
  UNIQUE (salon_id, idempotency_key),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, reward_id) REFERENCES rewards(salon_id, id),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id)
);
CREATE TRIGGER trg_reward_redemptions_updated BEFORE UPDATE ON reward_redemptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE invoice_items
  ADD FOREIGN KEY (salon_id, reward_redemption_id) REFERENCES reward_redemptions(salon_id, id);
CREATE UNIQUE INDEX uq_invoice_item_redemption ON invoice_items (reward_redemption_id) WHERE reward_redemption_id IS NOT NULL;

-- Immutable points ledger.
CREATE TABLE loyalty_transactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  customer_id        uuid NOT NULL,
  program_id         uuid NOT NULL,
  type               loyalty_txn_type NOT NULL,
  points             integer NOT NULL CHECK (points <> 0),
  balance_after      integer NOT NULL,
  source_key         text NOT NULL,        -- BR-L-2 e.g. earn:invoice:<id>
  invoice_id         uuid,
  refund_id          uuid,
  redemption_id      uuid,
  reason             text,
  created_by_user_id uuid REFERENCES users(id),
  expires_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, source_key),
  CHECK (balance_after >= 0 OR type = 'reverse'),           -- BR-L-3
  CHECK (type NOT IN ('earn') OR points > 0),
  CHECK (type NOT IN ('redeem', 'expire', 'reverse') OR points < 0),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, program_id) REFERENCES loyalty_programs(salon_id, id),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id),
  FOREIGN KEY (salon_id, refund_id) REFERENCES refunds(salon_id, id),
  FOREIGN KEY (salon_id, redemption_id) REFERENCES reward_redemptions(salon_id, id)
);
CREATE INDEX idx_loyalty_txn_customer ON loyalty_transactions (salon_id, customer_id, created_at DESC);
CREATE TRIGGER trg_loyalty_txn_immutable BEFORE UPDATE OR DELETE ON loyalty_transactions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE membership_plans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id      uuid NOT NULL REFERENCES salons(id),
  name_ar       text NOT NULL,
  name_en       text,
  description   text,
  price         numeric(12,2) NOT NULL CHECK (price >= 0),
  currency      char(3) NOT NULL DEFAULT 'EGP',
  billing_type  membership_billing_type NOT NULL DEFAULT 'one_time',
  duration_days integer NOT NULL CHECK (duration_days > 0),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id)
);
CREATE TRIGGER trg_membership_plans_updated BEFORE UPDATE ON membership_plans FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE invoice_items
  ADD FOREIGN KEY (salon_id, membership_plan_id) REFERENCES membership_plans(salon_id, id);

CREATE TABLE membership_plan_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL REFERENCES salons(id),
  plan_id     uuid NOT NULL,
  service_id  uuid NOT NULL,
  quantity    integer CHECK (quantity > 0),   -- NULL = unlimited during the period
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, service_id),
  FOREIGN KEY (salon_id, plan_id) REFERENCES membership_plans(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id)
);

CREATE TABLE customer_memberships (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  customer_id        uuid NOT NULL,
  plan_id            uuid NOT NULL,
  status             customer_membership_status NOT NULL DEFAULT 'active',
  plan_snapshot      jsonb NOT NULL,           -- name, price, items at purchase
  price_paid         numeric(12,2) NOT NULL CHECK (price_paid >= 0),
  currency           char(3) NOT NULL DEFAULT 'EGP',
  starts_at          timestamptz NOT NULL,
  ends_at            timestamptz NOT NULL,
  invoice_id         uuid,
  expiry_notified_at timestamptz,
  cancelled_at       timestamptz,
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, plan_id) REFERENCES membership_plans(salon_id, id),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id)
);
CREATE INDEX idx_customer_memberships_customer ON customer_memberships (salon_id, customer_id, status);
CREATE INDEX idx_customer_memberships_expiry ON customer_memberships (status, ends_at);
CREATE TRIGGER trg_customer_memberships_updated BEFORE UPDATE ON customer_memberships FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Append-only; reversal = negative quantity row.
CREATE TABLE membership_usage (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id               uuid NOT NULL REFERENCES salons(id),
  customer_membership_id uuid NOT NULL,
  service_id             uuid NOT NULL,
  quantity               integer NOT NULL DEFAULT 1 CHECK (quantity <> 0),
  appointment_id         uuid,
  invoice_item_id        uuid,
  idempotency_key        text,
  recorded_by_user_id    uuid REFERENCES users(id),
  used_at                timestamptz NOT NULL DEFAULT now(),
  created_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, idempotency_key),
  FOREIGN KEY (salon_id, customer_membership_id) REFERENCES customer_memberships(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  FOREIGN KEY (salon_id, invoice_item_id) REFERENCES invoice_items(salon_id, id)
);
CREATE INDEX idx_membership_usage ON membership_usage (salon_id, customer_membership_id, service_id);
CREATE TRIGGER trg_membership_usage_immutable BEFORE UPDATE OR DELETE ON membership_usage FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
