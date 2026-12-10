import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('switching members ignores a late balance response from the previous member', async () => {
  const elements = new Map();
  function element(id = '') {
    return {
      id, value: '', textContent: '', disabled: false, hidden: false,
      classList: { toggle() {} }, listeners: {},
      addEventListener(name, callback) { this.listeners[name] = callback; },
      append() {}, replaceChildren() {},
      querySelector() { return element(); },
    };
  }
  const document = {
    getElementById(id) { if (!elements.has(id)) elements.set(id, element(id)); return elements.get(id); },
    createElement() { return element(); },
  };
  const storage = new Map([['yoyo-member-id', 'first']]);
  const localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  const response = data => ({ ok: true, json: async () => data });
  let releaseOldBalance;
  const oldBalance = new Promise(resolve => { releaseOldBalance = resolve; });
  const fetch = async path => {
    if (path === '/members/first') return oldBalance;
    if (path === '/members/register') return response({ memberId: 'second', balance: 1000 });
    if (path === '/members/second') return response({ memberId: 'second', balance: 1000 });
    if (path.endsWith('/orders')) return response({ orders: [] });
    if (path === '/dashboard') return response({ pointsTotal: 1900, ledgerCount: 2, inventory: [], prizes: [], audit: { status: 'ok', issues: [], pending: 0 } });
    throw new Error(`Unexpected request: ${path}`);
  };
  runInNewContext(readFileSync(new URL('../../web/main.js', import.meta.url), 'utf8'), { document, localStorage, fetch, crypto: { randomUUID: () => 'id' } });
  document.getElementById('phone').value = '13800138001';
  const form = document.getElementById('register-form');
  await form.listeners.submit({ preventDefault() {}, currentTarget: form });
  assert.equal(document.getElementById('balance').textContent, 1000);
  releaseOldBalance(response({ memberId: 'first', balance: 900 }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.getElementById('balance').textContent, 1000);
  assert.equal(storage.get('yoyo-member-id'), 'second');
});
