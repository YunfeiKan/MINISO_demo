import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { simulate } from '../src/simulation.js';
import { initializeDatabase } from '../src/init-db.js';
import { createMemberService } from '../src/member/service.js';
import { createPointsService } from '../src/points/service.js';
import { createInventoryService } from '../src/inventory/service.js';
import { createLotteryService } from '../src/lottery/service.js';
import { reconcile } from '../src/reconcile.js';

test('simulation is reproducible and reconciles 200 members and 2000 draws', () => {
  const original = console.log;
  try {
    console.log = () => {};
    const first = simulate(2026);
    const second = simulate(2026);
    assert.deepEqual(first, second);
    assert.equal(first.members, 200);
    assert.equal(first.draws, 2000);
    assert.equal(first.prizes.reduce((sum, prize) => sum + prize.actual, 0), 2000);
    assert.deepEqual(first.prizes.map(prize => prize.actual), [3, 20, 200, 1777]);
    assert.equal(first.reconciliation.status, 'ok');
    assert.deepEqual(first.reconciliation.points, { granted: 200000, debited: 200000, refunded: 0, expected: 0, actual: 0 });
  } finally { console.log = original; }
});

test('reconciliation identifies account, inventory and per-order differences', () => {
  const database = new DatabaseSync(':memory:');
  const original = console.log;
  try {
    console.log = () => {};
    initializeDatabase(database);
    const points = createPointsService(database);
    const members = createMemberService(database, points);
    const inventory = createInventoryService(database);
    const lottery = createLotteryService(database, members, points, inventory, () => 0);
    lottery.initialize();
    const member = members.register('13800138000', 'registration');
    const order = lottery.draw(member.memberId, 'draw');
    assert.equal(reconcile(points, inventory, lottery).status, 'ok');
    database.prepare('UPDATE point_accounts SET balance = 899 WHERE member_id = ?').run(member.memberId);
    database.prepare("UPDATE inventory SET available = 1 WHERE prize_id = 'first'").run();
    database.prepare("DELETE FROM inventory_txn WHERE order_id = ? AND type = 'deduct'").run(order.orderId);
    const report = reconcile(points, inventory, lottery);
    assert.equal(report.status, 'issues');
    assert.ok(report.differences.some(item => item.kind === 'account' && item.id === member.memberId));
    assert.ok(report.differences.some(item => item.kind === 'inventory' && item.id === 'first'));
    assert.ok(report.differences.some(item => item.kind === 'order' && item.id === order.orderId));
  } finally { console.log = original; database.close(); }
});
