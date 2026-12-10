-- =====================================================================
-- 0013 Day close (cash drawer reconciliation) per branch and business day
--
-- A closing is a snapshot: the expected cash in the drawer (opening float +
-- cash taken − cash refunded − cash expenses − cash commission payouts), what
-- was counted, the difference, and how much was kept as tomorrow's float.
-- Financial record: never deleted; a wrong closing is voided (with a reason)
-- and the day closed again.
-- =====================================================================

CREATE TABLE cash_closings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id           uuid NOT NULL REFERENCES salons(id),
  branch_id          uuid NOT NULL,
  business_date      date NOT NULL,
  currency           char(3) NOT NULL DEFAULT 'EGP',
  opening_float      numeric(12,2) NOT NULL DEFAULT 0,
  cash_in            numeric(12,2) NOT NULL DEFAULT 0,
  cash_refunds       numeric(12,2) NOT NULL DEFAULT 0,
  cash_expenses      numeric(12,2) NOT NULL DEFAULT 0,
  cash_payouts       numeric(12,2) NOT NULL DEFAULT 0,
  expected_cash      numeric(12,2) NOT NULL,
  counted_cash       numeric(12,2) NOT NULL,
  difference         numeric(12,2) NOT NULL,
  float_kept         numeric(12,2) NOT NULL DEFAULT 0,
  deposited          numeric(12,2) NOT NULL,
  summary            jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes              text,
  idempotency_key    text,
  closed_by_user_id  uuid REFERENCES users(id),
  closed_at          timestamptz NOT NULL DEFAULT now(),
  voided_at          timestamptz,
  void_reason        text,
  voided_by_user_id  uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (salon_id, id),
  UNIQUE (salon_id, idempotency_key),
  CHECK (opening_float >= 0 AND counted_cash >= 0 AND float_kept >= 0 AND float_kept <= counted_cash),
  CHECK (difference = counted_cash - expected_cash),
  CHECK (deposited = counted_cash - float_kept),
  CHECK ((voided_at IS NULL) = (void_reason IS NULL)),
  FOREIGN KEY (salon_id, branch_id) REFERENCES branches(salon_id, id)
);
-- One live closing per branch and day.
CREATE UNIQUE INDEX uq_cash_closings_live ON cash_closings (salon_id, branch_id, business_date) WHERE voided_at IS NULL;
CREATE INDEX idx_cash_closings_branch ON cash_closings (salon_id, branch_id, business_date DESC);

ALTER TABLE cash_closings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cash_closings USING (salon_id = app_current_salon_id()) WITH CHECK (salon_id = app_current_salon_id());
GRANT SELECT, INSERT, UPDATE ON cash_closings TO app_runtime;

INSERT INTO permissions (code, module, description) VALUES
  ('cash.close',  'pos', 'Count the drawer and close the day'),
  ('cash.reopen', 'pos', 'Void a day closing so the day can be closed again');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN ('cash.close', 'cash.reopen')
 WHERE r.code IN ('OWNER', 'MANAGER');
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'cash.close'
 WHERE r.code = 'RECEPTIONIST';
