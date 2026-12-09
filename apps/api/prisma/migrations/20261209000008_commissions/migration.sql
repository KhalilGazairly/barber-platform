-- =====================================================================
-- 0008 Module H: Commissions (decision #5: CONFIGURABLE)
-- Rule scopes: staff+service | staff | service | salon default
-- =====================================================================
CREATE TYPE commission_calc_type   AS ENUM ('percentage', 'fixed');
CREATE TYPE commission_calc_basis  AS ENUM ('before_discount', 'after_discount');
CREATE TYPE commission_txn_type    AS ENUM ('earning', 'reversal', 'adjustment');
CREATE TYPE commission_payout_status AS ENUM ('draft', 'paid', 'voided');

CREATE TABLE commission_rules (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  staff_id           uuid,
  service_id         uuid,
  calculation_type   commission_calc_type NOT NULL,
  calculation_basis  commission_calc_basis NOT NULL DEFAULT 'after_discount',
  value              numeric(12,2) NOT NULL CHECK (value >= 0),
  effective_from     date NOT NULL,
  effective_to       date,
  is_active          boolean NOT NULL DEFAULT true,
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (calculation_type <> 'percentage' OR value <= 100),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id),
  -- BR-M-2: no overlapping active rules of the same scope
  CONSTRAINT commission_rules_no_overlap EXCLUDE USING gist (
    salon_id WITH =,
    (COALESCE(staff_id,   '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    (COALESCE(service_id, '00000000-0000-0000-0000-000000000000'::uuid)) WITH =,
    daterange(effective_from, effective_to, '[]') WITH &&
  ) WHERE (is_active)
);
CREATE TRIGGER trg_commission_rules_updated BEFORE UPDATE ON commission_rules FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE commission_transactions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id          uuid NOT NULL REFERENCES salons(id),
  branch_id         uuid NOT NULL,
  staff_id          uuid NOT NULL,
  invoice_id        uuid NOT NULL,
  invoice_item_id   uuid NOT NULL,
  refund_id         uuid,
  type              commission_txn_type NOT NULL,
  rule_id           uuid,
  rule_snapshot     jsonb NOT NULL,
  calculation_type  commission_calc_type NOT NULL,
  calculation_basis commission_calc_basis NOT NULL,
  rate_value        numeric(12,2) NOT NULL,
  base_amount       numeric(12,2) NOT NULL,
  amount            numeric(12,2) NOT NULL,   -- negative for reversals
  currency          char(3) NOT NULL DEFAULT 'EGP',
  earned_at         timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (type <> 'reversal' OR (refund_id IS NOT NULL AND amount <= 0)),
  CHECK (type <> 'earning' OR amount >= 0),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id),
  FOREIGN KEY (salon_id, invoice_item_id) REFERENCES invoice_items(salon_id, id),
  FOREIGN KEY (salon_id, refund_id) REFERENCES refunds(salon_id, id),
  FOREIGN KEY (salon_id, rule_id) REFERENCES commission_rules(salon_id, id)
);
-- BR-M-3 / BR-M-5: no duplicate generation
CREATE UNIQUE INDEX uq_commission_earning ON commission_transactions (invoice_item_id) WHERE type = 'earning';
CREATE UNIQUE INDEX uq_commission_reversal ON commission_transactions (refund_id, invoice_item_id) WHERE type = 'reversal';
CREATE INDEX idx_commission_txn_staff ON commission_transactions (salon_id, staff_id, earned_at);
CREATE TRIGGER trg_commission_txn_immutable BEFORE UPDATE OR DELETE ON commission_transactions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE commission_payouts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  staff_id           uuid NOT NULL,
  period_start       date NOT NULL,
  period_end         date NOT NULL,
  total_amount       numeric(12,2) NOT NULL,
  currency           char(3) NOT NULL DEFAULT 'EGP',
  status             commission_payout_status NOT NULL DEFAULT 'paid',
  method             payment_method NOT NULL DEFAULT 'cash',
  reference          text,
  notes              text,
  idempotency_key    text,
  paid_at            timestamptz,
  voided_at          timestamptz,
  void_reason        text,
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, idempotency_key),
  CHECK (period_end >= period_start),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id)
);
CREATE INDEX idx_commission_payouts_staff ON commission_payouts (salon_id, staff_id, period_end DESC);
CREATE TRIGGER trg_commission_payouts_updated BEFORE UPDATE ON commission_payouts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE commission_payout_items (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id                  uuid NOT NULL REFERENCES salons(id),
  payout_id                 uuid NOT NULL,
  commission_transaction_id uuid NOT NULL,
  amount                    numeric(12,2) NOT NULL,
  is_voided                 boolean NOT NULL DEFAULT false,
  created_at                timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, payout_id) REFERENCES commission_payouts(salon_id, id),
  FOREIGN KEY (salon_id, commission_transaction_id) REFERENCES commission_transactions(salon_id, id)
);
-- BR-M-6: a commission transaction is settled at most once
CREATE UNIQUE INDEX uq_payout_item_txn ON commission_payout_items (commission_transaction_id) WHERE NOT is_voided;
