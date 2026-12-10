import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/init-db.js';
import { createMemberService } from '../src/member/service.js';
import { createPointsService } from '../src/points/service.js';

function createDatabase() {
  const database = new DatabaseSync(':memory:');
  initializeDatabase(database);
  return database;
}

test('registration is idempotent and preserves the current balance', () => {
  const database = createDatabase();
  try {
    const members = createMemberService(database, createPointsService(database));
    const first = members.register('13800138000', 'first');
    assert.equal(first.balance, 1000);
    database.prepare('UPDATE point_accounts SET balance = 900 WHERE member_id = ?').run(first.memberId);
    const second = members.register('13800138000', 'second');
    assert.equal(second.memberId, first.memberId);
    assert.equal(second.balance, 900);
    assert.equal(database.prepare('SELECT count(*) AS count FROM members').get().count, 1);
    assert.equal(database.prepare('SELECT count(*) AS count FROM point_ledger').get().count, 1);
    assert.throws(() => members.register('bad-phone', 'invalid'), /手机号格式不正确/);
  } finally {
    database.close();
  }
});

test('switching phone numbers keeps each member balance independent', () => {
  const database = createDatabase();
  try {
    const points = createPointsService(database);
    const members = createMemberService(database, points);
    const first = members.register('13800138000', 'first');
    assert.equal(points.debit(first.memberId, 'first-order'), true);
    const second = members.register('13800138001', 'second');
    assert.notEqual(first.memberId, second.memberId);
    assert.equal(second.balance, 1000);
    assert.equal(members.register('13800138000', 'switch-back').balance, 900);
    assert.equal(points.getBalance(second.memberId), 1000);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM point_ledger WHERE type = 'grant'").get().count, 2);
  } finally {
    database.close();
  }
});

test('pending registration recovers after failure and never grants twice', () => {
  const database = createDatabase();
  try {
    const points = createPointsService(database);
    const failing = createMemberService(database, { grantRegistrationPoints() { throw new Error('暂时失败'); } });
    assert.throws(() => failing.register('13800138001', 'first'), /暂时失败/);
    const member = database.prepare('SELECT * FROM members').get();
    assert.equal(member.registration_status, 'pending_grant');
    points.grantRegistrationPoints(member.id, 'partial');
    const members = createMemberService(database, points);
    members.recoverPendingRegistrations();
    assert.equal(database.prepare('SELECT registration_status FROM members').get().registration_status, 'completed');
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 1000);
    assert.equal(database.prepare('SELECT count(*) AS count FROM point_ledger').get().count, 1);
  } finally {
    database.close();
  }
});

test('registration endpoint returns member and rejects invalid input', async () => {
  const database = createDatabase();
  const { app } = createApp(database);
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/members/register`;
    const send = phone => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone }) });
    const first = await send('13800138002');
    assert.equal(first.status, 200);
    const member = await first.json();
    assert.equal(member.balance, 1000);
    assert.equal((await (await send('13800138002')).json()).memberId, member.memberId);
    assert.equal((await send('invalid')).status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    database.close();
  }
});
