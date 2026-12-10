-- =====================================================================
-- 0014 Expenses from the business app: retry-safe recording, and
--      voiding split from recording so the front desk can log cash
--      taken from the drawer without being able to cancel entries.
-- =====================================================================
ALTER TABLE expenses ADD COLUMN idempotency_key text;
ALTER TABLE expenses ADD CONSTRAINT uq_expenses_idempotency UNIQUE (salon_id, idempotency_key);
CREATE INDEX idx_expenses_branch_date ON expenses (salon_id, branch_id, expense_date);

INSERT INTO permissions (code, module, description) VALUES
  ('expenses.void', 'pos', 'Void recorded expenses');

-- Owners and managers void; receptionists may now record (but not void or browse) expenses.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'expenses.void'
 WHERE r.code IN ('OWNER', 'MANAGER');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'expenses.manage'
 WHERE r.code = 'RECEPTIONIST';
