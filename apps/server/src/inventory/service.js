import { randomUUID } from 'node:crypto';

export function createInventoryService(database) {
  function initialize(prizes) {
    const insert = database.prepare('INSERT INTO inventory (prize_id, available) VALUES (?, ?) ON CONFLICT(prize_id) DO NOTHING');
    for (const prize of prizes) insert.run(prize.id, prize.stock);
  }

  function available(prizeId) {
    return (database.prepare('SELECT available FROM inventory WHERE prize_id = ?').get(prizeId)?.available ?? 0) > 0;
  }

  function deduct(prizeId, orderId) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = database.prepare("SELECT prize_id FROM inventory_txn WHERE order_id = ? AND type = 'deduct'").get(orderId);
      if (previous && previous.prize_id !== prizeId) throw new Error('订单库存记录不匹配');
      if (!previous) {
        const updated = database.prepare('UPDATE inventory SET available = available - 1, updated_at = CURRENT_TIMESTAMP WHERE prize_id = ? AND available >= 1').run(prizeId);
        if (!updated.changes) {
          database.exec('ROLLBACK');
          return false;
        }
        database.prepare("INSERT INTO inventory_txn (id, prize_id, order_id, type, qty) VALUES (?, ?, ?, 'deduct', 1)").run(randomUUID(), prizeId, orderId);
      }
      database.exec('COMMIT');
      return true;
    } catch (error) {
      if (database.isTransaction) database.exec('ROLLBACK');
      throw error;
    }
  }

  function restore(orderId, requireDeduction = false) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const deducted = database.prepare("SELECT prize_id FROM inventory_txn WHERE order_id = ? AND type = 'deduct'").get(orderId);
      const restored = database.prepare("SELECT 1 FROM inventory_txn WHERE order_id = ? AND type = 'revert'").get(orderId);
      if (requireDeduction && !deducted) throw new Error('库存扣减流水不存在');
      if (deducted && !restored) {
        const updated = database.prepare('UPDATE inventory SET available = available + 1, updated_at = CURRENT_TIMESTAMP WHERE prize_id = ?').run(deducted.prize_id);
        if (!updated.changes) throw new Error('库存记录不存在');
        database.prepare("INSERT INTO inventory_txn (id, prize_id, order_id, type, qty) VALUES (?, ?, ?, 'revert', 1)").run(randomUUID(), deducted.prize_id, orderId);
      }
      database.exec('COMMIT');
    } catch (error) {
      if (database.isTransaction) database.exec('ROLLBACK');
      throw error;
    }
  }
  function getAuditData() {
    return {
      stock: database.prepare('SELECT prize_id, available FROM inventory').all(),
      transactions: database.prepare('SELECT prize_id, order_id, type, qty FROM inventory_txn').all(),
    };
  }
  return { initialize, available, deduct, restore, getAuditData };
}
