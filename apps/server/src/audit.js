export function audit(points, inventory, lottery) {
  const { accounts, ledger } = points.getAuditData();
  const { stock, transactions } = inventory.getAuditData();
  const { prizes, orders } = lottery.getAuditData();
  const issues = [];
  const pending = orders.filter(order => ['created', 'selected', 'compensating', 'refunding'].includes(order.status)).length;
  const accountIds = new Set(accounts.map(account => account.member_id));
  for (const account of accounts) {
    const entries = ledger.filter(entry => entry.member_id === account.member_id);
    const expected = entries.reduce((sum, entry) => sum + (entry.type === 'debit' ? -entry.amount : entry.type === 'grant' || entry.type === 'refund' ? entry.amount : 0), 0);
    if (account.balance !== expected) issues.push('积分账户与流水不一致');
  }
  if (ledger.some(entry => !accountIds.has(entry.member_id) || !['grant', 'debit', 'refund'].includes(entry.type))) issues.push('存在无法核对的积分流水');
  const inventoryRows = prizes.map(prize => {
    const current = stock.find(item => item.prize_id === prize.id);
    const entries = transactions.filter(entry => entry.prize_id === prize.id);
    const expected = entries.reduce((sum, entry) => sum + (entry.type === 'deduct' ? -entry.qty : entry.type === 'revert' ? entry.qty : 0), prize.initial_stock);
    if (!current || current.available !== expected) issues.push(`${prize.level}库存与流水不一致`);
    return { level: prize.level, initial: prize.initial_stock, available: current?.available ?? null };
  });
  if (stock.some(item => !prizes.some(prize => prize.id === item.prize_id)) || transactions.some(entry => !prizes.some(prize => prize.id === entry.prize_id) || !['deduct', 'revert'].includes(entry.type))) issues.push('存在无法核对的库存流水');
  const orderIds = new Set(orders.map(order => order.id));
  if (ledger.some(entry => entry.order_id && !orderIds.has(entry.order_id)) || transactions.some(entry => !orderIds.has(entry.order_id))) issues.push('存在没有对应订单的流水');
  for (const order of orders) {
    if (['created', 'selected', 'compensating', 'refunding'].includes(order.status)) continue;
    const orderLedger = ledger.filter(entry => entry.order_id === order.id);
    const orderInventory = transactions.filter(entry => entry.order_id === order.id);
    const debit = ledger.filter(entry => entry.order_id === order.id && entry.type === 'debit' && entry.member_id === order.member_id && entry.amount === order.points_cost).length;
    const refund = ledger.filter(entry => entry.order_id === order.id && entry.type === 'refund' && entry.member_id === order.member_id && entry.amount === order.points_cost).length;
    const deduct = transactions.filter(entry => entry.order_id === order.id && entry.type === 'deduct' && entry.prize_id === order.prize_id && entry.qty === 1).length;
    const revert = transactions.filter(entry => entry.order_id === order.id && entry.type === 'revert' && entry.prize_id === order.prize_id && entry.qty === 1).length;
    const physical = prizes.some(prize => prize.id === order.prize_id);
    if (orderLedger.length !== debit + refund || orderInventory.length !== deduct + revert) issues.push('订单流水明细不匹配');
    if (order.status === 'completed' && (debit !== 1 || refund !== 0 || deduct !== Number(physical) || revert !== 0)) issues.push('完成订单与流水不一致');
    if (order.status === 'refunded' && (!physical || debit !== 1 || refund !== 1 || deduct !== 1 || revert !== 1)) issues.push('退款订单与流水不一致');
    if (order.status === 'failed' && (debit !== refund || deduct !== revert)) issues.push('失败订单补偿不完整');
    if (order.status === 'insufficient' && (debit || refund || deduct || revert)) issues.push('积分不足订单存在流水');
    if (!['completed', 'refunded', 'failed', 'insufficient'].includes(order.status)) issues.push('存在未知订单状态');
  }
  return {
    pointsTotal: accounts.reduce((sum, account) => sum + account.balance, 0),
    ledgerCount: ledger.length,
    inventory: inventoryRows,
    prizes: prizes.map(prize => ({ level: prize.level, count: orders.filter(order => order.prize_id === prize.id && ['completed', 'refunding', 'refunded'].includes(order.status)).length })),
    audit: { status: issues.length ? 'issues' : pending ? 'pending' : 'ok', issues: [...new Set(issues)], pending },
  };
}
