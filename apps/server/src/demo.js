import { DatabaseSync } from 'node:sqlite';
import { createApp } from './app.js';
import { initializeDatabase } from './init-db.js';
import { createPointsService } from './points/service.js';
import { createInventoryService } from './inventory/service.js';
import { createLotteryService } from './lottery/service.js';

export function createDemo() {
  const database = new DatabaseSync(':memory:');
  try {
    initializeDatabase(database);
    const { app, members } = createApp(database);
    const points = createPointsService(database);
    const inventory = createInventoryService(database);
    const seedLottery = createLotteryService(database, members, points, inventory, () => 0);
    const member = members.register('13800138000', 'demo-register');
    seedLottery.draw(member.memberId, 'demo-winning-order');
    return { app, database };
  } catch (error) {
    database.close();
    throw error;
  }
}
