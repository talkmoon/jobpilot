import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JsonStore } from '../src/store.js';
import { TaskRunner } from '../src/taskRunner.js';
import { NeedsAttentionError } from '../src/errors.js';
import { sleep } from '../src/utils.js';

function tempDir() {
  return fs.mkdtempSync(path.join(process.cwd(), 'test', '.tmp-runner-'));
}

async function waitUntil(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(20);
  }
  throw new Error('等待条件超时');
}

function createRunner(dir) {
  const store = new JsonStore(path.join(dir, 'jobpilot.json'));
  return {
    store,
    runner: new TaskRunner({ store, logger: { debug() {} } }),
  };
}

test('TaskRunner runs tasks sequentially and persists logs and results', async () => {
  const dir = tempDir();
  try {
    const { runner } = createRunner(dir);
    const order = [];
    const first = runner.enqueue({
      type: 'test',
      title: '任务一',
      run: async (ctx) => {
        order.push('1-start');
        ctx.log('自定义日志');
        await ctx.sleep(40);
        order.push('1-end');
        return { ok: 1 };
      },
    });
    const second = runner.enqueue({
      type: 'test',
      title: '任务二',
      run: async (ctx) => {
        order.push('2-start');
        await ctx.sleep(20);
        order.push('2-end');
        return { ok: 2 };
      },
    });
    assert.equal(first.status, 'running');
    assert.equal(runner.queuedCount(), 1);
    await waitUntil(() => second.status === 'succeeded');
    assert.deepEqual(order, ['1-start', '1-end', '2-start', '2-end']);
    assert.equal(first.status, 'succeeded');
    assert.deepEqual(first.result, { ok: 1 });
    assert.deepEqual(second.result, { ok: 2 });
    assert.ok(first.logs.some((log) => log.text === '自定义日志'));
    assert.equal(runner.activeTask(), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TaskRunner marks NeedsAttentionError tasks as attention', async () => {
  const dir = tempDir();
  try {
    const { runner } = createRunner(dir);
    const task = runner.enqueue({
      type: 'test',
      title: '需要验证',
      run: async () => {
        throw new NeedsAttentionError('遇到安全验证', { kind: 'verification' });
      },
    });
    await waitUntil(() => task.status === 'attention');
    assert.equal(task.error, '遇到安全验证');
    assert.ok(task.logs.some((log) => log.text.includes('遇到安全验证')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TaskRunner can cancel a running task and a queued task', async () => {
  const dir = tempDir();
  try {
    const { runner } = createRunner(dir);
    const running = runner.enqueue({
      type: 'test',
      title: '长任务',
      run: async (ctx) => {
        for (let index = 0; index < 100; index += 1) {
          await ctx.sleep(30);
        }
        return { done: true };
      },
    });
    await sleep(40);
    const runningCancel = runner.cancel(running.id);
    assert.equal(runningCancel.status, 'cancelling');
    await waitUntil(() => running.status === 'cancelled');
    assert.equal(running.error, null);

    const blocker = runner.enqueue({
      type: 'test',
      title: '阻挡任务',
      run: async (ctx) => {
        await ctx.sleep(100);
        return { ok: true };
      },
    });
    const queued = runner.enqueue({
      type: 'test',
      title: '排队任务',
      run: async () => ({ ok: true }),
    });
    const queuedCancel = runner.cancel(queued.id);
    assert.equal(queuedCancel.status, 'cancelled');
    assert.equal(queued.status, 'cancelled');
    await waitUntil(() => blocker.status === 'succeeded');
    assert.equal(queued.status, 'cancelled');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
