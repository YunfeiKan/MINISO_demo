import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemo } from '../src/demo.js';

test('demo starts with a refundable prize and resets independently', () => {
  const first = createDemo();
  try {
    const member = first.database.prepare('SELECT id FROM members WHERE phone = ?').get('13800138000');
    const order = first.database.prepare('SELECT id, status FROM draw_orders').get();
    assert.equal(order.status, 'completed');
    assert.equal(first.database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    assert.equal(first.database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 2);
    assert.ok(member.id);
    assert.ok(order.id);
    const second = createDemo();
    try {
      assert.equal(second.database.prepare('SELECT COUNT(*) AS count FROM draw_orders').get().count, 1);
      assert.equal(second.database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    } finally { second.database.close(); }
  } finally { first.database.close(); }
});

test('demo API can refund the seeded order without changing a fresh demo', async () => {
  const { app, database } = createDemo();
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.on('error', reject);
  });
  try {
    const member = database.prepare('SELECT id FROM members').get();
    const order = database.prepare('SELECT id FROM draw_orders').get();
    const response = await fetch(`http://127.0.0.1:${server.address().port}/lottery/refund`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ memberId: member.id, orderId: order.id }),
    });
    assert.equal(response.status, 200);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 1000);
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 3);
    const fresh = createDemo();
    try { assert.equal(fresh.database.prepare('SELECT balance FROM point_accounts').get().balance, 900); }
    finally { fresh.database.close(); }
  } finally {
    await new Promise(resolve => server.close(resolve));
    database.close();
  }
});
