import { randomUUID } from 'node:crypto';

export function createPointsService(database) {
  function grantRegistrationPoints(memberId, requestId) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const grant = database.prepare(`
        INSERT INTO point_ledger (id, member_id, type, amount, status)
        VALUES (?, ?, 'grant', 1000, 'completed')
        ON CONFLICT DO NOTHING
      `).run(randomUUID(), memberId);
      if (grant.changes === 1) {
        database.prepare(`
          INSERT INTO point_accounts (member_id, balance) VALUES (?, 1000)
          ON CONFLICT(member_id) DO UPDATE SET
            balance = balance + 1000, updated_at = CURRENT_TIMESTAMP
        `).run(memberId);
      }
      const account = database.prepare('SELECT balance FROM point_accounts WHERE member_id = ?').get(memberId);
      if (!account) throw new Error('积分账户不存在');
      database.exec('COMMIT');
      if (grant.changes === 1) {
        console.log(JSON.stringify({ requestId, module: 'points', action: 'registration_grant', memberId, result: 'success', time: new Date().toISOString() }));
      }
      return account.balance;
    } catch (error) {
      if (database.isTransaction) database.exec('ROLLBACK');
      throw error;
    }
  }
  function debit(memberId, orderId) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = database.prepare("SELECT 1 FROM point_ledger WHERE order_id = ? AND type = 'debit'").get(orderId);
      if (!previous) {
        const updated = database.prepare('UPDATE point_accounts SET balance = balance - 100, updated_at = CURRENT_TIMESTAMP WHERE member_id = ? AND balance >= 100').run(memberId);
        if (!updated.changes) {
          database.exec('ROLLBACK');
          return false;
        }
        database.prepare("INSERT INTO point_ledger (id, member_id, order_id, type, amount, status) VALUES (?, ?, ?, 'debit', 100, 'completed')").run(randomUUID(), memberId, orderId);
      }
      database.exec('COMMIT');
      return true;
    } catch (error) {
      if (database.isTransaction) database.exec('ROLLBACK');
      throw error;
    }
  }

  function refundDebit(memberId, orderId, requireDebit = false) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const debit = database.prepare("SELECT 1 FROM point_ledger WHERE order_id = ? AND member_id = ? AND type = 'debit'").get(orderId, memberId);
      const refund = database.prepare("SELECT 1 FROM point_ledger WHERE order_id = ? AND type = 'refund'").get(orderId);
      if (requireDebit && !debit) throw new Error('积分扣减流水不存在');
      if (debit && !refund) {
        const updated = database.prepare('UPDATE point_accounts SET balance = balance + 100, updated_at = CURRENT_TIMESTAMP WHERE member_id = ?').run(memberId);
        if (!updated.changes) throw new Error('积分账户不存在');
        database.prepare("INSERT INTO point_ledger (id, member_id, order_id, type, amount, status) VALUES (?, ?, ?, 'refund', 100, 'completed')").run(randomUUID(), memberId, orderId);
      }
      database.exec('COMMIT');
    } catch (error) {
      if (database.isTransaction) database.exec('ROLLBACK');
      throw error;
    }
  }
  function getBalance(memberId) {
    return database.prepare('SELECT balance FROM point_accounts WHERE member_id = ?').get(memberId)?.balance ?? null;
  }

  function getAuditData() {
    return {
      accounts: database.prepare('SELECT member_id, balance FROM point_accounts').all(),
      ledger: database.prepare('SELECT member_id, order_id, type, amount FROM point_ledger WHERE status = ?').all('completed'),
    };
  }
  return { grantRegistrationPoints, debit, refundDebit, getBalance, getAuditData };
}
