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
  const member = members.register('13800138000', 'register');
  return { database, points, members, inventory, lottery, member };
}

test('draw deducts once, records a prize and prevents repeated requests', () => {
  const { database, lottery, member } = setup();
  try {
    const first = lottery.draw(member.memberId, 'draw-1');
    assert.equal(first.result, '一等奖');
    assert.deepEqual(lottery.draw(member.memberId, 'draw-1'), first);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    assert.equal(database.prepare('SELECT available FROM inventory WHERE prize_id = ?').get('first').available, 2);
    assert.equal(database.prepare("SELECT count(*) AS count FROM point_ledger WHERE type = 'debit'").get().count, 1);
    assert.equal(database.prepare('SELECT count(*) AS count FROM draw_orders').get().count, 1);
    assert.throws(() => lottery.draw('another', 'draw-1'), /请求 ID 已被使用/);
  } finally { database.close(); }
});

test('insufficient points never deducts or awards a prize', () => {
  const { database, lottery, member } = setup();
  try {
    database.prepare('UPDATE point_accounts SET balance = 99').run();
    assert.throws(() => lottery.draw(member.memberId, 'draw-2'), /积分不足/);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 99);
    assert.equal(database.prepare('SELECT count(*) AS count FROM inventory_txn').get().count, 0);
    assert.equal(database.prepare('SELECT status FROM draw_orders').get().status, 'insufficient');
  } finally { database.close(); }
});

test('sold-out prizes are excluded and losing outcomes still cost points', () => {
  const { database, lottery, member } = setup(total => total - 1);
  try {
    database.prepare('UPDATE inventory SET available = 0').run();
    const result = lottery.draw(member.memberId, 'draw-3');
    assert.equal(result.result, '谢谢参与');
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    assert.equal(database.prepare('SELECT count(*) AS count FROM inventory_txn').get().count, 0);
  } finally { database.close(); }
});

test('strategy B renormalizes remaining weights after first prize sells out', () => {
  const positions = [0, 499, 500, 2499, 2500, 9899];
  const totals = [];
  const { database, lottery, member } = setup(total => {
    totals.push(total);
    return positions.shift();
  });
  try {
    database.prepare("UPDATE inventory SET available = 0 WHERE prize_id = 'first'").run();
    const results = Array.from({ length: 6 }, (_, index) => lottery.draw(member.memberId, `normalized-${index}`).result);
    assert.deepEqual(totals, Array(6).fill(9900));
    assert.deepEqual(results, ['二等奖', '二等奖', '三等奖', '三等奖', '谢谢参与', '谢谢参与']);
  } finally { database.close(); }
});

test('selection log records strategy and candidate weights', () => {
  const { database, lottery, member } = setup(() => 0);
  const originalLog = console.log;
  const messages = [];
  try {
    database.prepare("UPDATE inventory SET available = 0 WHERE prize_id = 'first'").run();
    console.log = message => messages.push(JSON.parse(message));
    const result = lottery.draw(member.memberId, 'logged-draw');
    const log = messages.find(message => message.action === 'select_prize');
    assert.equal(log.strategy, 'B');
    assert.equal(log.requestId, 'logged-draw');
    assert.equal(log.orderId, result.orderId);
    assert.equal(log.totalWeight, 9900);
    assert.deepEqual(log.candidates, [
      { prizeId: 'second', weight: 500 },
      { prizeId: 'third', weight: 2000 },
      { prizeId: 'none', weight: 7400 },
    ]);
    assert.equal(log.selectedPrizeId, 'second');
  } finally {
    console.log = originalLog;
    database.close();
  }
});

test('failure after inventory deduction restores stock and points', () => {
  const { database, lottery, member } = setup();
  try {
    database.exec("CREATE TRIGGER fail_completion BEFORE UPDATE OF status ON draw_orders WHEN NEW.status = 'completed' BEGIN SELECT RAISE(FAIL, 'test failure'); END");
    assert.throws(() => lottery.draw(member.memberId, 'draw-4'), /test failure/);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 1000);
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 3);
    assert.equal(database.prepare('SELECT status FROM draw_orders').get().status, 'failed');
    assert.throws(() => lottery.draw(member.memberId, 'draw-4'), /抽奖失败/);
  } finally { database.close(); }
});

test('interrupted draw resumes without charging twice', () => {
  const { database, points, lottery, member } = setup();
  try {
    database.prepare("INSERT INTO draw_orders (id, member_id, request_id, status, prize_id, result) VALUES ('interrupted', ?, 'retry', 'selected', 'first', '一等奖')").run(member.memberId);
    points.debit(member.memberId, 'interrupted');
    lottery.recoverPending();
    assert.equal(lottery.draw(member.memberId, 'retry').result, '一等奖');
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 2);
  } finally { database.close(); }
});

test('draw endpoint accepts a stable request ID', async () => {
  const database = new DatabaseSync(':memory:');
  initializeDatabase(database);
  const { app, members } = createApp(database);
  const member = members.register('13800138001', 'registration');
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/lottery/draw`;
    const send = body => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const first = await send({ memberId: member.memberId, requestId: 'http-draw' });
    assert.equal(first.status, 200);
    const result = await first.json();
    assert.equal((await (await send({ memberId: member.memberId, requestId: 'http-draw' })).json()).orderId, result.orderId);
    assert.equal((await send({ memberId: member.memberId })).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    database.close();
  }
});

test('ten paid draws exhaust registration points and the next request is rejected', async () => {
  const database = new DatabaseSync(':memory:');
  initializeDatabase(database);
  const { app } = createApp(database);
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, body) => fetch(base + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const member = await (await post('/members/register', { phone: '13800138005' })).json();
    for (let index = 0; index < 10; index++) {
      const response = await post('/lottery/draw', { memberId: member.memberId, requestId: `draw-${index}` });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).pointsCost, 100);
    }
    const response = await post('/lottery/draw', { memberId: member.memberId, requestId: 'insufficient' });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /积分不足/);
    assert.equal(database.prepare('SELECT balance FROM point_accounts WHERE member_id = ?').get(member.memberId).balance, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'debit'").get().count, 10);
    const failedOrder = database.prepare("SELECT id, result, prize_id FROM draw_orders WHERE request_id = 'insufficient'").get();
    assert.equal(failedOrder.result, null);
    assert.equal(failedOrder.prize_id, null);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM inventory_txn WHERE order_id = ?').get(failedOrder.id).count, 0);
    assert.equal((await post('/lottery/draw', { memberId: member.memberId, requestId: 'insufficient' })).status, 409);
  } finally {
    await new Promise(resolve => server.close(resolve));
    database.close();
  }
});
