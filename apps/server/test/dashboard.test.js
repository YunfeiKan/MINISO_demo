import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/init-db.js';

test('page APIs show current account, orders and reconciliation after refund', async () => {
  const database = new DatabaseSync(':memory:');
  initializeDatabase(database);
  const { app } = createApp(database);
  database.prepare("UPDATE prize_items SET probability = 0 WHERE id <> 'first'").run();
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await fetch(base + '/')).status, 200);
    const member = await (await post('/members/register', { phone: '13800138000' })).json();
    const draw = await (await post('/lottery/draw', { memberId: member.memberId, requestId: 'dashboard-test' })).json();
    assert.equal((await (await fetch(`${base}/members/${member.memberId}`)).json()).balance, 900);
    assert.equal((await (await fetch(`${base}/members/${member.memberId}/orders`)).json()).orders[0].id, draw.orderId);
    let dashboard = await (await fetch(base + '/dashboard')).json();
    assert.equal(dashboard.audit.status, 'ok');
    assert.equal(dashboard.inventory.find(prize => prize.level === '一等奖').available, 2);
    assert.equal((await post('/lottery/refund', { memberId: member.memberId, orderId: draw.orderId })).status, 200);
    dashboard = await (await fetch(base + '/dashboard')).json();
    assert.equal(dashboard.pointsTotal, 1000);
    assert.equal(dashboard.audit.status, 'ok');
    assert.equal(dashboard.inventory.find(prize => prize.level === '一等奖').available, 3);
    database.prepare('UPDATE point_accounts SET balance = 999').run();
    assert.equal((await (await fetch(base + '/dashboard')).json()).audit.status, 'issues');
  } finally {
    await new Promise(resolve => server.close(resolve));
    database.close();
  }
});
