import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { BossExtensionBridge } from '../src/bossExtensionBridge.js';
import { NeedsAttentionError, NeedsLoginError } from '../src/errors.js';

async function startBridge(t, options = {}) {
  const bridge = new BossExtensionBridge({
    logger: { debug() {} },
    extensionDir: 'C:\\dev\\jobpilot\\extension\\boss',
    ...options,
  });
  const server = http.createServer();
  bridge.attach(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    bridge.close();
    await new Promise((resolve) => server.close(resolve));
  });
  return { bridge, server };
}

async function connectClient(bridge, server, t) {
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/boss-extension/ws`, {
    origin: 'chrome-extension://test-client',
  });
  t.after(() => ws.close());
  await once(ws, 'open');
  const connected = bridge.waitForConnection(1000);
  ws.send(JSON.stringify({ type: 'hello', clientId: 'test-client', version: '0.0.1' }));
  await connected;
  return ws;
}

test('BOSS extension bridge dispatches search commands and resolves job results', async (t) => {
  const { bridge, server } = await startBridge(t);
  const ws = await connectClient(bridge, server, t);
  const logs = [];
  let command = null;
  ws.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type !== 'command') return;
    command = message;
    ws.send(JSON.stringify({ type: 'status', id: message.id, message: '正在读取搜索结果…' }));
    ws.send(
      JSON.stringify({
        type: 'result',
        id: message.id,
        ok: true,
        result: {
          jobs: [
            {
              url: 'https://www.zhipin.com/job_detail/test-1.html',
              title: '前端开发工程师',
              company: '示例科技',
            },
          ],
          finalUrl: 'https://www.zhipin.com/web/geek/jobs?query=test',
        },
      }),
    );
  });
  const result = await bridge.search({
    url: 'https://www.zhipin.com/web/geek/jobs?query=test',
    keyword: '前端开发',
    city: '西安',
    page: 1,
    log: (text) => logs.push(text),
    throwIfCancelled: () => {},
  });
  assert.equal(command.command.type, 'boss.search');
  assert.equal(command.command.url, 'https://www.zhipin.com/web/geek/jobs?query=test');
  assert.equal(result.jobs.length, 1);
  assert.equal(result.jobs[0].title, '前端开发工程师');
  assert.ok(logs.includes('正在读取搜索结果…'));
});

test('BOSS extension bridge maps extension error kinds to JobPilot errors', async (t) => {
  const { bridge, server } = await startBridge(t);
  const ws = await connectClient(bridge, server, t);
  ws.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type !== 'command') return;
    ws.send(
      JSON.stringify({
        type: 'result',
        id: message.id,
        ok: false,
        error: { kind: 'login', message: 'BOSS直聘 需要登录后才能继续' },
      }),
    );
  });
  await assert.rejects(
    () =>
      bridge.search({
        url: 'https://www.zhipin.com/web/geek/jobs?query=test',
        throwIfCancelled: () => {},
      }),
    (error) => error instanceof NeedsLoginError && /需要登录/.test(error.message),
  );
});

test('BOSS extension bridge reports connection instructions while no extension is connected', async (t) => {
  const { bridge } = await startBridge(t);
  await assert.rejects(
    () => bridge.waitForConnection(40),
    (error) =>
      error instanceof NeedsAttentionError &&
      error.message.includes('extension\\boss') &&
      error.message.includes('chrome://extensions'),
  );
});
