import { DatabaseSync } from 'node:sqlite';
import { initializeDatabase } from './init-db.js';
import { createMemberService } from './member/service.js';
import { createPointsService } from './points/service.js';
import { createInventoryService } from './inventory/service.js';
import { createLotteryService } from './lottery/service.js';
import { reconcile } from './reconcile.js';

function seededRandom(seed) {
  let state = seed >>> 0;
  return maximum => {
    const limit = Math.floor(0x100000000 / maximum) * maximum;
    let value;
    do {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      value = state;
    } while (value >= limit);
    return value % maximum;
  };
}

export function simulate(seed = 2026) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('随机种子必须是 0 到 4294967295 的整数');
  const database = new DatabaseSync(':memory:');
  try {
    initializeDatabase(database);
    const points = createPointsService(database);
    const members = createMemberService(database, points);
    const inventory = createInventoryService(database);
    const lottery = createLotteryService(database, members, points, inventory, seededRandom(seed));
    lottery.initialize();
    const counts = { first: 0, second: 0, third: 0, none: 0 };
    for (let memberIndex = 0; memberIndex < 200; memberIndex++) {
      const member = members.register(`138${String(memberIndex).padStart(8, '0')}`, `register-${memberIndex}`);
      for (let drawIndex = 0; drawIndex < 10; drawIndex++) {
        const result = lottery.draw(member.memberId, `draw-${memberIndex}-${drawIndex}`);
        counts[result.prizeId]++;
      }
    }
    const report = reconcile(points, inventory, lottery);
    const configuration = [
      { id: 'first', level: '一等奖', probability: 0.01, stock: 3 },
      { id: 'second', level: '二等奖', probability: 0.05, stock: 20 },
      { id: 'third', level: '三等奖', probability: 0.20, stock: 200 },
      { id: 'none', level: '谢谢参与', probability: 0.74, stock: null },
    ];
    return {
      seed, members: 200, draws: 2000, strategy: 'B',
      prizes: configuration.map(prize => ({ ...prize, actual: counts[prize.id], theoretical: 2000 * prize.probability, difference: counts[prize.id] - 2000 * prize.probability })),
      explanation: '理论值为固定原始概率×2000的无库存限制参考值，不是策略B下的期望；实际差异受有限库存、随机波动和剩余奖项重归一化影响。',
      reconciliation: report,
    };
  } finally {
    database.close();
  }
}
