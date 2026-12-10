import { randomInt, randomUUID } from 'node:crypto';

const prizes = [
  { id: 'first', level: '一等奖', weight: 100, stock: 3 },
  { id: 'second', level: '二等奖', weight: 500, stock: 20 },
  { id: 'third', level: '三等奖', weight: 2000, stock: 200 },
  { id: 'none', level: '谢谢参与', weight: 7400, stock: null },
];

function clientError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function createLotteryService(database, members, points, inventory, chooseRandom = randomInt) {
  function initialize() {
    const insert = database.prepare('INSERT INTO prize_items (id, level, probability, initial_stock) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING');
    for (const prize of prizes) insert.run(prize.id, prize.level, prize.weight, prize.stock);
    inventory.initialize(prizes.filter(prize => prize.stock !== null));
  }

  function find(orderId) {
    return database.prepare('SELECT * FROM draw_orders WHERE id = ?').get(orderId);
  }

  function compensate(order) {
    inventory.restore(order.id);
    points.refundDebit(order.member_id, order.id);
    database.prepare("UPDATE draw_orders SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
  }

  function completeRefund(order) {
    inventory.restore(order.id, true);
    points.refundDebit(order.member_id, order.id, true);
    database.prepare("UPDATE draw_orders SET status = 'refunded', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'refunding'").run(order.id);
    return find(order.id);
  }

  function refund(memberId, orderId) {
    if (typeof memberId !== 'string' || !memberId.trim() || typeof orderId !== 'string' || !orderId.trim()) {
      throw clientError('需要会员 ID 和订单 ID');
    }
    let order = find(orderId);
    if (!order || order.member_id !== memberId) throw clientError('订单不存在', 404);
    if (order.status === 'completed') {
      const prize = database.prepare('SELECT initial_stock FROM prize_items WHERE id = ?').get(order.prize_id);
      if (!prize || prize.initial_stock === null) throw clientError('谢谢参与不可退款', 409);
      database.prepare("UPDATE draw_orders SET status = 'refunding', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND member_id = ? AND status = 'completed'").run(orderId, memberId);
      order = find(orderId);
    }
    if (order.status === 'refunding') order = completeRefund(order);
    if (order.status !== 'refunded') throw clientError('订单不可退款', 409);
    return { orderId: order.id, status: order.status, pointsRefunded: order.points_cost };
  }

  function process(order) {
    if (order.status === 'compensating') {
      compensate(order);
      return find(order.id);
    }
    try {
      if (!points.debit(order.member_id, order.id)) {
        database.prepare("UPDATE draw_orders SET status = 'insufficient', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
        return find(order.id);
      }
      while (true) {
        order = find(order.id);
        let prize = order.prize_id && database.prepare('SELECT * FROM prize_items WHERE id = ?').get(order.prize_id);
        if (!prize) {
          const candidates = database.prepare('SELECT * FROM prize_items WHERE active = 1').all()
            .filter(item => item.initial_stock === null || inventory.available(item.id));
          const total = candidates.reduce((sum, item) => sum + item.probability, 0);
          if (total <= 0) throw new Error('奖池未配置');
          let selected = chooseRandom(total);
          prize = candidates.find(item => { selected -= item.probability; return selected < 0; });
          database.prepare("UPDATE draw_orders SET prize_id = ?, result = ?, status = 'selected', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(prize.id, prize.level, order.id);
          console.log(JSON.stringify({ requestId: order.request_id, module: 'lottery', action: 'select_prize', orderId: order.id, strategy: 'B', candidates: candidates.map(item => ({ prizeId: item.id, weight: item.probability })), totalWeight: total, selectedPrizeId: prize.id, time: new Date().toISOString() }));
        }
        if (prize.initial_stock === null || inventory.deduct(prize.id, order.id)) {
          database.prepare("UPDATE draw_orders SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
          return find(order.id);
        }
        console.log(JSON.stringify({ requestId: order.request_id, module: 'inventory', action: 'deduct', orderId: order.id, prizeId: prize.id, result: 'out_of_stock', reason: '库存不足，重新抽取', time: new Date().toISOString() }));
        database.prepare("UPDATE draw_orders SET prize_id = NULL, result = NULL, status = 'created', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(order.id);
      }
    } catch (error) {
      const current = find(order.id);
      if (current?.status === 'completed') return current;
      database.prepare("UPDATE draw_orders SET status = 'compensating', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status != 'completed'").run(order.id);
      try { compensate(order); } catch (compensationError) {
        console.error(JSON.stringify({ module: 'lottery', action: 'compensate', orderId: order.id, result: 'failed', reason: compensationError.message }));
      }
      throw error;
    }
  }

  function draw(memberId, requestId) {
    if (typeof memberId !== 'string' || !memberId || typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128) {
      throw clientError('需要会员 ID 和抽奖请求 ID');
    }
    let order = database.prepare('SELECT * FROM draw_orders WHERE request_id = ?').get(requestId);
    if (order && order.member_id !== memberId) throw clientError('请求 ID 已被使用', 409);
    if (!order) {
      if (!members.isRegistered(memberId)) throw clientError('会员不存在', 404);
      database.prepare('INSERT INTO draw_orders (id, member_id, request_id) VALUES (?, ?, ?)').run(randomUUID(), memberId, requestId);
      order = database.prepare('SELECT * FROM draw_orders WHERE request_id = ?').get(requestId);
    }
    if (['created', 'selected', 'compensating'].includes(order.status)) order = process(order);
    if (order.status === 'insufficient') throw clientError('积分不足', 409);
    if (order.status === 'compensating') throw clientError('退款处理中，请稍后重试', 503);
    if (!['completed', 'refunding', 'refunded'].includes(order.status)) throw clientError('抽奖失败，积分已退回', 409);
    return { orderId: order.id, result: order.result, prizeId: order.prize_id, pointsCost: order.points_cost };
  }

  function recoverPending() {
    const orders = database.prepare("SELECT * FROM draw_orders WHERE status IN ('created', 'selected', 'compensating', 'refunding')").all();
    for (const order of orders) {
      try { if (order.status === 'refunding') completeRefund(order); else process(order); } catch (error) {
        console.error(JSON.stringify({ module: 'lottery', action: 'recover', orderId: order.id, result: 'failed', reason: error.message }));
      }
    }
  }
  function listOrders(memberId) {
    return database.prepare('SELECT id, result, prize_id, status, points_cost, created_at FROM draw_orders WHERE member_id = ? ORDER BY created_at DESC, rowid DESC').all(memberId);
  }
  function getAuditData() {
    return {
      prizes: database.prepare('SELECT id, level, initial_stock FROM prize_items WHERE initial_stock IS NOT NULL').all(),
      orders: database.prepare('SELECT id, member_id, prize_id, result, status, points_cost FROM draw_orders').all(),
    };
  }
  return { initialize, draw, refund, recoverPending, listOrders, getAuditData };
}
