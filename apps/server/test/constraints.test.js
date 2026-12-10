import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

test('database constraints protect balances and business operations', () => {
  const database = new DatabaseSync(':memory:');
  try {
    database.exec(readFileSync(new URL('../src/schema.sql', import.meta.url), 'utf8'));
    database.exec(readFileSync(new URL('../src/constraints.sql', import.meta.url), 'utf8'));

    database.exec("INSERT INTO members(id, phone) VALUES ('m1', '123')");
    assert.throws(() => database.exec("INSERT INTO members(id, phone) VALUES ('m2', '123')"));

    assert.throws(() => database.exec("INSERT INTO point_accounts(member_id, balance) VALUES ('m1', -1)"));
    database.exec("INSERT INTO point_accounts(member_id, balance) VALUES ('m1', 100)");
    assert.throws(() => database.exec("UPDATE point_accounts SET balance = -1 WHERE member_id = 'm1'"));
    assert.throws(() => database.exec("INSERT INTO inventory(prize_id, available) VALUES ('p1', -1)"));
    database.exec("INSERT INTO inventory(prize_id, available) VALUES ('p1', 1)");
    assert.throws(() => database.exec("UPDATE inventory SET available = -1 WHERE prize_id = 'p1'"));

    database.exec("INSERT INTO point_ledger(id, member_id, type, amount, status) VALUES ('g1', 'm1', 'grant', 1000, 'completed')");
    assert.throws(() => database.exec("INSERT INTO point_ledger(id, member_id, type, amount, status) VALUES ('g2', 'm1', 'grant', 1000, 'completed')"));
    database.exec("INSERT INTO point_ledger(id, member_id, order_id, type, amount, status) VALUES ('d1', 'm1', 'o1', 'debit', 100, 'completed')");
    assert.throws(() => database.exec("INSERT INTO point_ledger(id, member_id, order_id, type, amount, status) VALUES ('d2', 'm1', 'o1', 'debit', 100, 'completed')"));
    database.exec("INSERT INTO inventory_txn(id, prize_id, order_id, type, qty) VALUES ('i1', 'p1', 'o1', 'deduct', 1)");
    assert.throws(() => database.exec("INSERT INTO inventory_txn(id, prize_id, order_id, type, qty) VALUES ('i2', 'p1', 'o1', 'deduct', 1)"));
    database.exec("INSERT INTO draw_orders(id, member_id, request_id) VALUES ('o1', 'm1', 'r1')");
    assert.throws(() => database.exec("INSERT INTO draw_orders(id, member_id, request_id) VALUES ('o2', 'm1', 'r1')"));

    assert.equal(database.prepare("SELECT balance FROM point_accounts WHERE member_id = 'm1'").get().balance, 100);
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'p1'").get().available, 1);
  } finally {
    database.close();
  }
});
