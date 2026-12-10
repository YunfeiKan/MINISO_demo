import { randomUUID } from 'node:crypto';
import express from 'express';
import { createMemberService } from './member/service.js';
import { createPointsService } from './points/service.js';
import { createInventoryService } from './inventory/service.js';
import { createLotteryService } from './lottery/service.js';
import { audit } from './audit.js';
import { fileURLToPath } from 'node:url';

export function createApp(database) {
  const app = express();
  const points = createPointsService(database);
  const members = createMemberService(database, points);
  const inventory = createInventoryService(database);
  const lottery = createLotteryService(database, members, points, inventory);
  lottery.initialize();
  app.use(express.json({ limit: '16kb' }));
  app.use(express.static(fileURLToPath(new URL('../../web/', import.meta.url))));
  app.get('/members/:memberId', (request, response) => {
    const { memberId } = request.params;
    if (!members.isRegistered(memberId)) return response.status(404).json({ error: '会员不存在' });
    response.json({ memberId, balance: points.getBalance(memberId) });
  });
  app.get('/members/:memberId/orders', (request, response) => {
    if (!members.isRegistered(request.params.memberId)) return response.status(404).json({ error: '会员不存在' });
    response.json({ orders: lottery.listOrders(request.params.memberId) });
  });
  app.get('/dashboard', (request, response) => response.json(audit(points, inventory, lottery)));
  app.post('/members/register', (request, response, next) => {
    const requestId = randomUUID();
    try {
      const member = members.register(request.body?.phone, requestId);
      console.log(JSON.stringify({ requestId, module: 'member', action: 'register', memberId: member.memberId, result: 'success', time: new Date().toISOString() }));
      response.json({ requestId, ...member });
    } catch (error) {
      console.error(JSON.stringify({ requestId, module: 'member', action: 'register', result: 'failed', reason: error.message, time: new Date().toISOString() }));
      next(error);
    }
  });
  app.post('/lottery/draw', (request, response, next) => {
    try {
      const { memberId, requestId } = request.body ?? {};
      const result = lottery.draw(memberId, requestId);
      console.log(JSON.stringify({ requestId, module: 'lottery', action: 'draw', orderId: result.orderId, result: 'success', time: new Date().toISOString() }));
      response.json({ requestId, ...result });
    } catch (error) {
      next(error);
    }
  });
  app.post('/lottery/refund', (request, response, next) => {
    const requestId = randomUUID();
    const { memberId, orderId } = request.body ?? {};
    try {
      const result = lottery.refund(memberId, orderId);
      console.log(JSON.stringify({ requestId, module: 'lottery', action: 'refund', orderId, result: 'success', time: new Date().toISOString() }));
      response.json({ requestId, ...result });
    } catch (error) {
      console.error(JSON.stringify({ requestId, module: 'lottery', action: 'refund', orderId, result: 'failed', reason: error.message, time: new Date().toISOString() }));
      next(error);
    }
  });
  app.use((error, request, response, next) => {
    const status = error.status >= 400 && error.status < 600 ? error.status : 500;
    response.status(status).json({ error: status === 500 ? '服务器内部错误' : error.message });
  });
  return { app, members, lottery };
}
