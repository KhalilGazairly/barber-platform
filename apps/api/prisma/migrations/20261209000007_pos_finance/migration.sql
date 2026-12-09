-- =====================================================================
-- 0007 Module G: POS & Finance  (decision #2: ONSITE payments)
-- Financial rows are never deleted (no DELETE grant, see 0011).
-- =====================================================================
CREATE TYPE invoice_status AS ENUM ('draft', 'issued', 'partially_paid', 'paid', 'voided', 'refunded', 'partially_refunded');
CREATE TYPE invoice_item_type AS ENUM ('service', 'product', 'membership', 'custom');
CREATE TYPE inventory_txn_type AS ENUM ('purchase', 'sale', 'adjustment', 'return', 'transfer_in', 'transfer_out');

CREATE TABLE invoice_sequences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    uuid NOT NULL UNIQUE REFERENCES salons(id),
  last_number bigint NOT NULL DEFAULT 0 CHECK (last_number >= 0)
);

CREATE TABLE products (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id        uuid NOT NULL REFERENCES salons(id),
  sku             text,
  name_ar         text NOT NULL CHECK (length(trim(name_ar)) > 0),
  name_en         text,
  price           numeric(12,2) NOT NULL CHECK (price >= 0),
  cost_price      numeric(12,2) CHECK (cost_price >= 0),
  track_inventory boolean NOT NULL DEFAULT true,
  is_active       boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, sku)
);
CREATE TRIGGER trg_products_updated BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE branch_inventory (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id         uuid NOT NULL REFERENCES salons(id),
  branch_id        uuid NOT NULL,
  product_id       uuid NOT NULL,
  quantity_on_hand numeric(12,2) NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  reorder_level    numeric(12,2) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_id, product_id),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, product_id) REFERENCES products(salon_id, id)
);
CREATE TRIGGER trg_branch_inventory_updated BEFORE UPDATE ON branch_inventory FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE invoices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id            uuid NOT NULL REFERENCES salons(id),
  branch_id           uuid NOT NULL,
  invoice_number      text,                         -- assigned on issue
  customer_id         uuid,                         -- NULL = anonymous walk-in
  appointment_id      uuid,
  queue_entry_id      uuid,
  status              invoice_status NOT NULL DEFAULT 'draft',
  currency            char(3) NOT NULL DEFAULT 'EGP',
  subtotal            numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_total      numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  tax_total           numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total               numeric(12,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  amount_paid         numeric(12,2) NOT NULL DEFAULT 0,
  amount_refunded     numeric(12,2) NOT NULL DEFAULT 0,
  tax_rate_snapshot   numeric(5,2) NOT NULL DEFAULT 0,
  prices_include_tax  boolean NOT NULL DEFAULT true,
  notes               text,
  issued_at           timestamptz,
  paid_at             timestamptz,
  voided_at           timestamptz,
  void_reason         text,
  created_by_user_id  uuid REFERENCES users(id),
  issued_by_user_id   uuid REFERENCES users(id),
  voided_by_user_id   uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, invoice_number),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, customer_id) REFERENCES customers(salon_id, id),
  FOREIGN KEY (salon_id, appointment_id) REFERENCES appointments(salon_id, id),
  FOREIGN KEY (salon_id, queue_entry_id) REFERENCES queue_entries(salon_id, id),
  CHECK (amount_paid >= 0 AND amount_paid <= total),
  CHECK (amount_refunded >= 0 AND amount_refunded <= amount_paid),
  CHECK (status = 'draft' OR invoice_number IS NOT NULL),
  CHECK (discount_total <= subtotal)
);
-- one live invoice per appointment / queue entry
CREATE UNIQUE INDEX uq_invoice_appointment ON invoices (appointment_id) WHERE appointment_id IS NOT NULL AND status <> 'voided';
CREATE UNIQUE INDEX uq_invoice_queue_entry ON invoices (queue_entry_id) WHERE queue_entry_id IS NOT NULL AND status <> 'voided';
CREATE INDEX idx_invoices_branch_issued ON invoices (salon_id, branch_id, issued_at);
CREATE INDEX idx_invoices_customer ON invoices (salon_id, customer_id, issued_at DESC);
CREATE INDEX idx_invoices_status ON invoices (salon_id, status);
CREATE TRIGGER trg_invoices_updated BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE invoice_items (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id              uuid NOT NULL REFERENCES salons(id),
  invoice_id            uuid NOT NULL,
  item_type             invoice_item_type NOT NULL,
  service_id            uuid,
  product_id            uuid,
  membership_plan_id    uuid,             -- FK added in 0009
  appointment_item_id   uuid,
  staff_id              uuid,             -- performer (commission)
  description_ar        text NOT NULL,
  description_en        text,
  quantity              numeric(10,2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price            numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  line_subtotal         numeric(12,2) NOT NULL CHECK (line_subtotal >= 0),  -- quantity * unit_price
  discount_amount       numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_amount            numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  line_total            numeric(12,2) NOT NULL CHECK (line_total >= 0),
  reward_redemption_id  uuid,             -- FK added in 0009
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  CHECK (discount_amount <= line_subtotal),
  CHECK ((item_type = 'service') = (service_id IS NOT NULL)),
  CHECK ((item_type = 'product') = (product_id IS NOT NULL)),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id),
  FOREIGN KEY (salon_id, service_id) REFERENCES services(salon_id, id),
  FOREIGN KEY (salon_id, product_id) REFERENCES products(salon_id, id),
  FOREIGN KEY (salon_id, appointment_item_id) REFERENCES appointment_items(salon_id, id),
  FOREIGN KEY (salon_id, staff_id) REFERENCES staff(salon_id, id)
);
CREATE INDEX idx_invoice_items_invoice ON invoice_items (salon_id, invoice_id);
CREATE INDEX idx_invoice_items_staff ON invoice_items (salon_id, staff_id);

-- BR-P-2: items of non-draft invoices are immutable
CREATE OR REPLACE FUNCTION invoice_items_only_in_draft() RETURNS trigger
  LANGUAGE plpgsql AS
$$
DECLARE v_status invoice_status;
BEGIN
  SELECT status INTO v_status FROM invoices
   WHERE id = COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'invoice items can only change while the invoice is draft'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;
CREATE TRIGGER trg_invoice_items_draft_only
  BEFORE INSERT OR UPDATE OR DELETE ON invoice_items
  FOR EACH ROW EXECUTE FUNCTION invoice_items_only_in_draft();

CREATE TABLE payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id            uuid NOT NULL REFERENCES salons(id),
  branch_id           uuid NOT NULL,
  invoice_id          uuid NOT NULL,
  method              payment_method NOT NULL,
  amount              numeric(12,2) NOT NULL CHECK (amount > 0),
  currency            char(3) NOT NULL DEFAULT 'EGP',
  reference           text,
  idempotency_key     text,
  received_by_user_id uuid REFERENCES users(id),
  received_at         timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, idempotency_key),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id)
);
CREATE INDEX idx_payments_invoice ON payments (salon_id, invoice_id);
CREATE INDEX idx_payments_received ON payments (salon_id, branch_id, received_at);
CREATE TRIGGER trg_payments_immutable BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE refunds (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id            uuid NOT NULL REFERENCES salons(id),
  branch_id           uuid NOT NULL,
  invoice_id          uuid NOT NULL,
  payment_id          uuid,
  method              payment_method NOT NULL,
  amount              numeric(12,2) NOT NULL CHECK (amount > 0),
  currency            char(3) NOT NULL DEFAULT 'EGP',
  reason              text NOT NULL,
  idempotency_key     text,
  refunded_by_user_id uuid REFERENCES users(id),
  refunded_at         timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, idempotency_key),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, invoice_id) REFERENCES invoices(salon_id, id),
  FOREIGN KEY (salon_id, payment_id) REFERENCES payments(salon_id, id)
);
CREATE INDEX idx_refunds_invoice ON refunds (salon_id, invoice_id);
CREATE TRIGGER trg_refunds_immutable BEFORE UPDATE OR DELETE ON refunds FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE inventory_transactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  branch_id          uuid NOT NULL,
  product_id         uuid NOT NULL,
  type               inventory_txn_type NOT NULL,
  quantity_change    numeric(12,2) NOT NULL CHECK (quantity_change <> 0),
  quantity_after     numeric(12,2) NOT NULL CHECK (quantity_after >= 0),
  unit_cost          numeric(12,2) CHECK (unit_cost >= 0),
  invoice_item_id    uuid,
  reason             text,
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id),
  FOREIGN KEY (salon_id, product_id) REFERENCES products(salon_id, id),
  FOREIGN KEY (salon_id, invoice_item_id) REFERENCES invoice_items(salon_id, id)
);
CREATE INDEX idx_inventory_txn_product ON inventory_transactions (salon_id, branch_id, product_id, created_at);
CREATE TRIGGER trg_inventory_txn_immutable BEFORE UPDATE OR DELETE ON inventory_transactions FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TABLE expenses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id            uuid NOT NULL REFERENCES salons(id),
  branch_id           uuid,
  category            text NOT NULL,
  amount              numeric(12,2) NOT NULL CHECK (amount > 0),
  currency            char(3) NOT NULL DEFAULT 'EGP',
  expense_date        date NOT NULL,
  payment_method      payment_method NOT NULL DEFAULT 'cash',
  description         text,
  receipt_url         text,
  recorded_by_user_id uuid REFERENCES users(id),
  voided_at           timestamptz,
  void_reason         text,
  voided_by_user_id   uuid REFERENCES users(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id)
);
CREATE INDEX idx_expenses_date ON expenses (salon_id, expense_date);
CREATE TRIGGER trg_expenses_updated BEFORE UPDATE ON expenses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
