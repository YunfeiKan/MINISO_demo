import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { initializeDatabase } from '../src/init-db.js';
import { createInventoryService } from '../src/inventory/service.js';
import { createLotteryService } from '../src/lottery/service.js';
import { createMemberService } from '../src/member/service.js';
import { createPointsService } from '../src/points/service.js';

test('concurrent database connections cannot oversell the last item', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'yoyo-inventory-'));
  const path = join(directory, 'test.db');
  const database = new DatabaseSync(path);
  const workers = [];
  try {
    initializeDatabase(database);
    database.prepare('INSERT INTO inventory (prize_id, available) VALUES (?, ?)').run('first', 1);
    const barrier = new SharedArrayBuffer(4);
    const moduleUrl = new URL('../src/inventory/service.js', import.meta.url).href;
    const code = `
      const { parentPort, workerData } = require('node:worker_threads');
      const { DatabaseSync } = require('node:sqlite');
      (async () => {
        const { createInventoryService } = await import(workerData.moduleUrl);
        const db = new DatabaseSync(workerData.path);
        db.exec('PRAGMA busy_timeout = 10000');
        parentPort.postMessage({ ready: true });
        Atomics.wait(new Int32Array(workerData.barrier), 0, 0);
        try { parentPort.postMessage({ result: createInventoryService(db).deduct('first', workerData.orderId) }); }
        finally { db.close(); }
      })().catch(error => { throw error; });
    `;
    const runs = Array.from({ length: 8 }, (_, index) => {
      const worker = new Worker(code, { eval: true, workerData: { moduleUrl, path, barrier, orderId: `order-${index}` } });
      workers.push(worker);
      let markReady;
      const ready = new Promise(resolve => { markReady = resolve; });
      const result = new Promise((resolve, reject) => {
        worker.on('message', message => message.ready ? markReady() : resolve(message.result));
        worker.on('error', error => { markReady(); reject(error); });
        worker.on('exit', code => { if (code !== 0) { markReady(); reject(new Error(`Worker exited: ${code}`)); } });
      });
      return { ready, result };
    });
    await Promise.all(runs.map(run => run.ready));
    Atomics.store(new Int32Array(barrier), 0, 1);
    Atomics.notify(new Int32Array(barrier), 0);
    const results = await Promise.all(runs.map(run => run.result));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(database.prepare('SELECT available FROM inventory').get().available, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM inventory_txn').get().count, 1);
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
    database.close();
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test('failed stock ledger insertion rolls back the deduction', () => {
  const database = new DatabaseSync(':memory:');
  try {
    initializeDatabase(database);
    database.exec("INSERT INTO inventory (prize_id, available) VALUES ('first', 1)");
    database.exec("CREATE TRIGGER fail_inventory_txn BEFORE INSERT ON inventory_txn BEGIN SELECT RAISE(FAIL, 'ledger failure'); END");
    assert.throws(() => createInventoryService(database).deduct('first', 'order'), /ledger failure/);
    assert.equal(database.prepare('SELECT available FROM inventory').get().available, 1);
  } finally { database.close(); }
});

test('stock depleted after selection triggers a new draw', () => {
  const database = new DatabaseSync(':memory:');
  try {
    initializeDatabase(database);
    const points = createPointsService(database);
    const members = createMemberService(database, points);
    const inventory = createInventoryService(database);
    const competingInventory = {
      ...inventory,
      deduct(prizeId, orderId) {
        if (prizeId === 'first') database.prepare("UPDATE inventory SET available = 0 WHERE prize_id = 'first'").run();
        return inventory.deduct(prizeId, orderId);
      },
    };
    const lottery = createLotteryService(database, members, points, competingInventory, () => 0);
    lottery.initialize();
    const member = members.register('13800138000', 'registration');
    const result = lottery.draw(member.memberId, 'competition');
    assert.equal(result.result, '二等奖');
    assert.equal(database.prepare("SELECT available FROM inventory WHERE prize_id = 'first'").get().available, 0);
    assert.equal(database.prepare('SELECT balance FROM point_accounts').get().balance, 900);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM inventory_txn').get().count, 1);
  } finally { database.close(); }
});
