const byId = id => document.getElementById(id);
const notice = byId('notice');
const drawButton = byId('draw-button');
let memberId = localStorage.getItem('yoyo-member-id');
let pendingDraw = JSON.parse(localStorage.getItem('yoyo-pending-draw') || 'null');

function show(message, error = false) {
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.hidden = false;
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '请求失败');
    error.status = response.status;
    throw error;
  }
  return data;
}

function post(path, body) {
  return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

function text(tag, value, className) {
  const element = document.createElement(tag);
  element.textContent = value;
  if (className) element.className = className;
  return element;
}

async function refreshMember() {
  if (!memberId) return;
  const requestedMemberId = memberId;
  const member = await api(`/members/${encodeURIComponent(requestedMemberId)}`);
  if (requestedMemberId !== memberId) return;
  byId('balance').textContent = member.balance ?? '—';
  byId('member-status').textContent = '会员已就绪';
  drawButton.disabled = false;
  byId('refresh-orders').disabled = false;
}

async function refreshOrders() {
  if (!memberId) return;
  const requestedMemberId = memberId;
  const { orders } = await api(`/members/${encodeURIComponent(requestedMemberId)}/orders`);
  if (requestedMemberId !== memberId) return;
  const container = byId('orders');
  container.replaceChildren();
  if (!orders.length) container.append(text('p', '还没有抽奖记录', 'empty'));
  const statusLabels = { completed: '已完成', refunded: '已退款', refunding: '退款中', failed: '抽奖失败', insufficient: '积分不足', shipped: '已发货', created: '处理中', selected: '处理中', compensating: '退款中' };
  for (const order of orders) {
    const row = text('div', '', 'order');
    const description = document.createElement('div');
    description.append(text('strong', order.result || '未产生结果'), text('p', `订单 ${order.id} · ${order.created_at} UTC`));
    const actions = text('div', '', 'order-action');
    actions.append(text('span', statusLabels[order.status] || order.status));
    if (order.status === 'completed' && order.prize_id && order.prize_id !== 'none') {
      const button = text('button', '申请退款');
      button.type = 'button';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await post('/lottery/refund', { memberId: requestedMemberId, orderId: order.id });
          show('退款成功，积分和库存已回补。');
          await refreshAll();
        } catch (error) { show(error.message, true); button.disabled = false; }
      });
      actions.append(button);
    }
    row.append(description, actions);
    container.append(row);
  }
}

async function refreshDashboard() {
  const data = await api('/dashboard');
  const container = byId('dashboard');
  container.replaceChildren();
  const stats = text('div', '', 'stats');
  const auditLabel = data.audit.status === 'ok' ? '通过' : data.audit.status === 'pending' ? '处理中' : '存在差异';
  for (const [label, value] of [['全部会员积分总额', data.pointsTotal], ['全部会员积分流水', `${data.ledgerCount} 笔`], ['对账状态', auditLabel]]) {
    const item = text('div', '', 'stat'); item.append(text('span', label), text('strong', String(value))); stats.append(item);
  }
  container.append(stats);
  if (data.audit.pending) container.append(text('p', `${data.audit.pending} 笔订单正在处理，对账尚未完成。`, 'empty'));
  if (data.audit.issues.length) container.append(text('p', data.audit.issues.join('；'), 'empty'));
  const details = text('div', '', 'details');
  for (const [heading, rows] of [['奖品库存', data.inventory.map(item => [item.level, `${item.available ?? '—'} / ${item.initial}`])], ['累计中奖记录', data.prizes.map(item => [item.level, `${item.count} 次`])]]) {
    const section = document.createElement('div'); section.append(text('h3', heading));
    for (const [label, value] of rows) { const row = text('div', '', 'detail-row'); row.append(text('span', label), text('strong', value)); section.append(row); }
    details.append(section);
  }
  container.append(details);
}

async function refreshAll() {
  await Promise.all([refreshMember(), refreshOrders(), refreshDashboard()]);
}

byId('register-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button'); button.disabled = true;
  try {
    const member = await post('/members/register', { phone: byId('phone').value });
    if (pendingDraw && pendingDraw.memberId !== member.memberId) {
      show('上一位会员有未确认的抽奖，请先切回该会员并重试。', true);
      return;
    }
    if (memberId !== member.memberId) {
      byId('balance').textContent = member.balance;
      byId('member-status').textContent = '正在切换会员';
      byId('orders').replaceChildren(text('p', '正在加载订单…', 'empty'));
      byId('draw-result').textContent = '准备好了吗？';
      byId('draw-order').textContent = '点击按钮开始抽奖';
      drawButton.disabled = true;
      byId('refresh-orders').disabled = true;
    }
    memberId = member.memberId;
    localStorage.setItem('yoyo-member-id', memberId);
    show('会员已就绪。');
    await refreshAll();
  } catch (error) { show(error.message, true); } finally { button.disabled = false; }
});

drawButton.addEventListener('click', async () => {
  if (!memberId) return;
  drawButton.disabled = true;
  if (!pendingDraw || pendingDraw.memberId !== memberId) {
    pendingDraw = { memberId, requestId: crypto.randomUUID() };
    localStorage.setItem('yoyo-pending-draw', JSON.stringify(pendingDraw));
  }
  try {
    const result = await post('/lottery/draw', pendingDraw);
    pendingDraw = null; localStorage.removeItem('yoyo-pending-draw');
    byId('draw-result').textContent = result.result;
    byId('draw-order').textContent = `订单号：${result.orderId}`;
    show('抽奖完成。');
    try { await refreshAll(); } catch { show('抽奖已完成，但数据刷新失败，请手动刷新页面。', true); }
  } catch (error) {
    if (error.status && error.status < 500) { pendingDraw = null; localStorage.removeItem('yoyo-pending-draw'); }
    show(error.status && error.status < 500 ? error.message : `${error.message}，请再次点击以重试同一笔抽奖。`, true);
  } finally { drawButton.disabled = false; }
});

byId('refresh-orders').addEventListener('click', () => refreshOrders().catch(error => show(error.message, true)));
byId('refresh-dashboard').addEventListener('click', () => refreshDashboard().catch(error => show(error.message, true)));
refreshAll().catch(error => show(`加载失败：${error.message}。请重新注册或刷新页面。`, true));
