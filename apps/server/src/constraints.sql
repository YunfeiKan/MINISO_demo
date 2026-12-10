CREATE UNIQUE INDEX IF NOT EXISTS idx_point_ledger_order_type
  ON point_ledger(order_id, type);

CREATE UNIQUE INDEX IF NOT EXISTS idx_point_ledger_member_grant
  ON point_ledger(member_id) WHERE type = 'grant';

CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_txn_order_type
  ON inventory_txn(order_id, type);

CREATE UNIQUE INDEX IF NOT EXISTS idx_draw_orders_request_id
  ON draw_orders(request_id);

CREATE INDEX IF NOT EXISTS idx_draw_orders_member_created
  ON draw_orders(member_id, created_at);

CREATE INDEX IF NOT EXISTS idx_point_ledger_member_created
  ON point_ledger(member_id, created_at);

CREATE TRIGGER IF NOT EXISTS point_accounts_balance_insert
BEFORE INSERT ON point_accounts
WHEN NEW.balance < 0
BEGIN
  SELECT RAISE(ABORT, 'point balance cannot be negative');
END;

CREATE TRIGGER IF NOT EXISTS point_accounts_balance_update
BEFORE UPDATE OF balance ON point_accounts
WHEN NEW.balance < 0
BEGIN
  SELECT RAISE(ABORT, 'point balance cannot be negative');
END;

CREATE TRIGGER IF NOT EXISTS inventory_available_insert
BEFORE INSERT ON inventory
WHEN NEW.available < 0
BEGIN
  SELECT RAISE(ABORT, 'inventory cannot be negative');
END;

CREATE TRIGGER IF NOT EXISTS inventory_available_update
BEFORE UPDATE OF available ON inventory
WHEN NEW.available < 0
BEGIN
  SELECT RAISE(ABORT, 'inventory cannot be negative');
END;
