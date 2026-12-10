import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { initializeDatabase } from '../src/init-db.js';
import { createMemberService } from '../src/member/service.js';
import { createPointsService } from '../src/points/service.js';
import { createInventoryService } from '../src/inventory/service.js';
import { createLotteryService } from '../src/lottery/service.js';
import { createApp } from '../src/app.js';

function setup(random = () => 0) {
  const database = new DatabaseSync(':memory:');
  initializeDatabase(database);
  const points = createPointsService(database);
  const members = createMemberService(database, points);
  const inventory = createInventoryService(database);
  const lottery = createLotteryService(database, members, points, inventory, random);
  lottery.initialize();
  const member = members.register('13800138000', 'registration');
  return { database, member, lottery };
}

test('winning refund restores points and stock exactly once', () => {
  const { database, member, lottery } = setup();
  try {
    const draw = lottery.draw(member.memberId, 'winning-draw');
    const refund = lottery.refund(member.memberId, draw.orderId);
    assert.equal(refund.status, 'refunded');
    assert.deepEqual(lottery.refund(member.memberId, draw.orderId), refund);
    assert.equal(lottery.draw(member.memberId, 'winning-draw').orderId, draw.orderId);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 1000);
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 3);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'refund'").get().count, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM inventory_txn WHERE type = 'revert'").get().count, 1);
  } finally { database.close(); }
});

test('losing, shipped, failed and other members orders cannot be refunded', () => {
  const losing = setup(total => total - 1);
  try {
    const order = losing.lottery.draw(losing.member.memberId, 'losing');
    assert.throws(() => losing.lottery.refund(losing.member.memberId, order.orderId), /谢谢参与不可退款/);
    assert.equal(losing.database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
  } finally { losing.database.close(); }
  const winning = setup();
  try {
    const order = winning.lottery.draw(winning.member.memberId, 'winning');
    assert.throws(() => winning.lottery.refund('other-member', order.orderId), /订单不存在/);
    winning.database.prepare("UPDATE draw_orders SET status = 'shipped' WHERE id = ?").run(order.orderId);
    assert.throws(() => winning.lottery.refund(winning.member.memberId, order.orderId), /订单不可退款/);
    winning.database.prepare("UPDATE draw_orders SET status = 'failed' WHERE id = ?").run(order.orderId);
    assert.throws(() => winning.lottery.refund(winning.member.memberId, order.orderId), /订单不可退款/);
  } finally { winning.database.close(); }
});

test('partially completed refund recovers without repeating stock restoration', () => {
  const { database, member, lottery } = setup();
  try {
    const order = lottery.draw(member.memberId, 'refund-retry');
    database.exec("CREATE TRIGGER fail_refund BEFORE INSERT ON point_ledger WHEN NEW.type = 'refund' BEGIN SELECT RAISE(FAIL, 'refund failure'); END");
    assert.throws(() => lottery.refund(member.memberId, order.orderId), /refund failure/);
    assert.equal(database.prepare('SELECT status FROM draw_orders').get().status, 'refunding');
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 3);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    database.exec('DROP TRIGGER fail_refund');
    lottery.recoverPending();
    assert.equal(lottery.refund(member.memberId, order.orderId).status, 'refunded');
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 1000);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM inventory_txn WHERE type = 'revert'").get().count, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'refund'").get().count, 1);
  } finally { database.close(); }
});

test('automatic compensation retries after an intermediate failure', () => {
  const { database, member, lottery } = setup();
  try {
    database.exec("CREATE TRIGGER fail_completion BEFORE UPDATE OF status ON draw_orders WHEN NEW.status = 'completed' BEGIN SELECT RAISE(FAIL, 'draw failure'); END");
    database.exec("CREATE TRIGGER fail_refund BEFORE INSERT ON point_ledger WHEN NEW.type = 'refund' BEGIN SELECT RAISE(FAIL, 'refund failure'); END");
    assert.throws(() => lottery.draw(member.memberId, 'automatic'), /draw failure/);
    assert.equal(database.prepare('SELECT status FROM draw_orders').get().status, 'compensating');
    database.exec('DROP TRIGGER fail_refund');
    lottery.recoverPending();
    assert.equal(database.prepare('SELECT status FROM draw_orders').get().status, 'failed');
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 1000);
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 3);
    lottery.recoverPending();
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'refund'").get().count, 1);
  } finally { database.close(); }
});

test('refund endpoint accepts a member and order ID', async () => {
  const database = new DatabaseSync(':memory:');
  initializeDatabase(database);
  const { app, members } = createApp(database);
  const member = members.register('13800138001', 'registration');
  database.prepare("UPDATE prize_items SET probability = 0 WHERE id <> 'first'").run();
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  try {
    const post = (path, body) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const draw = await (await post('/lottery/draw', { memberId: member.memberId, requestId: 'http-refund' })).json();
    const response = await post('/lottery/refund', { memberId: member.memberId, orderId: draw.orderId });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, 'refunded');
    assert.equal((await post('/lottery/refund', { memberId: member.memberId })).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    database.close();
  }
});
