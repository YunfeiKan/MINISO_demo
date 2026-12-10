export function reconcile(points, inventory, lottery) {
  const { accounts, ledger } = points.getAuditData();
  const { stock, transactions } = inventory.getAuditData();
  const { prizes, orders } = lottery.getAuditData();
  const differences = [];
  const add = (kind, id, message, expected, actual) => differences.push({ kind, id, message, expected, actual });
  const accountIds = new Set(accounts.map(item => item.member_id));
  const orderIds = new Set(orders.map(item => item.id));
  const prizeIds = new Set(prizes.map(item => item.id));
  const pending = orders.filter(order => ['created', 'selected', 'compensating', 'refunding'].includes(order.status));

  for (const account of accounts) {
    const entries = ledger.filter(entry => entry.member_id === account.member_id);
    const expected = entries.reduce((sum, entry) => sum + (entry.type === 'debit' ? -entry.amount : entry.type === 'grant' || entry.type === 'refund' ? entry.amount : 0), 0);
    if (account.balance !== expected) add('account', account.member_id, '积分账户与流水不一致', expected, account.balance);
  }
  for (const entry of ledger) {
    if (!accountIds.has(entry.member_id)) add('ledger', entry.order_id ?? entry.member_id, '流水对应账户不存在', '账户存在', '账户不存在');
    if (!['grant', 'debit', 'refund'].includes(entry.type)) add('ledger', entry.order_id ?? entry.member_id, '未知积分流水类型', 'grant/debit/refund', entry.type);
    if ((entry.type === 'grant' && entry.order_id !== null) || (entry.type !== 'grant' && !entry.order_id)) add('ledger', entry.order_id ?? entry.member_id, '积分流水订单标识不正确', entry.type === 'grant' ? null : '订单ID', entry.order_id);
    if (entry.order_id && !orderIds.has(entry.order_id)) add('ledger', entry.order_id, '积分流水对应订单不存在', '订单存在', '订单不存在');
  }

  const inventoryRows = prizes.map(prize => {
    const current = stock.find(item => item.prize_id === prize.id);
    const entries = transactions.filter(entry => entry.prize_id === prize.id);
    const deducted = entries.filter(entry => entry.type === 'deduct').reduce((sum, entry) => sum + entry.qty, 0);
    const restored = entries.filter(entry => entry.type === 'revert').reduce((sum, entry) => sum + entry.qty, 0);
    const expected = prize.initial_stock - deducted + restored;
    if (!current || current.available !== expected) add('inventory', prize.id, '库存与流水不一致', expected, current?.available ?? null);
    return { prizeId: prize.id, level: prize.level, initial: prize.initial_stock, deducted, restored, expected, actual: current?.available ?? null };
  });
  for (const item of stock) if (!prizeIds.has(item.prize_id)) add('inventory', item.prize_id, '库存对应奖项不存在', '奖项存在', '奖项不存在');
  for (const entry of transactions) {
    if (!prizeIds.has(entry.prize_id)) add('inventory_txn', entry.order_id, '库存流水对应奖项不存在', '奖项存在', entry.prize_id);
    if (!orderIds.has(entry.order_id)) add('inventory_txn', entry.order_id, '库存流水对应订单不存在', '订单存在', '订单不存在');
    if (!['deduct', 'revert'].includes(entry.type)) add('inventory_txn', entry.order_id, '未知库存流水类型', 'deduct/revert', entry.type);
  }

  for (const order of orders) {
    if (pending.includes(order)) continue;
    const entries = ledger.filter(entry => entry.order_id === order.id);
    const movements = transactions.filter(entry => entry.order_id === order.id);
    const debit = entries.filter(entry => entry.type === 'debit' && entry.member_id === order.member_id && entry.amount === order.points_cost).length;
    const refund = entries.filter(entry => entry.type === 'refund' && entry.member_id === order.member_id && entry.amount === order.points_cost).length;
    const deduct = movements.filter(entry => entry.type === 'deduct' && entry.prize_id === order.prize_id && entry.qty === 1).length;
    const revert = movements.filter(entry => entry.type === 'revert' && entry.prize_id === order.prize_id && entry.qty === 1).length;
    const physical = prizeIds.has(order.prize_id);
    if (entries.length !== debit + refund || movements.length !== deduct + revert) add('order', order.id, '流水明细与订单不匹配', '会员、奖项、数量及金额一致', { entries, movements });
    const actual = { debit, refund, deduct, revert };
    let expected;
    if (order.status === 'completed' || (order.status === 'shipped' && physical)) expected = { debit: 1, refund: 0, deduct: Number(physical), revert: 0 };
    else if (order.status === 'refunded' && physical) expected = { debit: 1, refund: 1, deduct: 1, revert: 1 };
    else if (order.status === 'insufficient') expected = { debit: 0, refund: 0, deduct: 0, revert: 0 };
    else if (order.status === 'failed') {
      if (debit !== refund || deduct !== revert) add('order', order.id, '失败订单补偿不完整', '扣减与回补数量一致', actual);
    } else add('order', order.id, '未知或不合法的订单状态', '有效订单状态', order.status);
    if (expected && Object.keys(expected).some(key => actual[key] !== expected[key])) add('order', order.id, '订单与流水数量不一致', expected, actual);
  }

  const sums = type => ledger.filter(entry => entry.type === type).reduce((sum, entry) => sum + entry.amount, 0);
  const granted = sums('grant');
  const debited = sums('debit');
  const refunded = sums('refund');
  return {
    status: differences.length ? 'issues' : pending.length ? 'pending' : 'ok',
    pendingOrderIds: pending.map(order => order.id),
    points: { granted, debited, refunded, expected: granted - debited + refunded, actual: accounts.reduce((sum, account) => sum + account.balance, 0) },
    inventory: inventoryRows,
    differences,
  };
}
