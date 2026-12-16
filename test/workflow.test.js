import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { normalizePreferences, normalizeProfile } from '../src/defaults.js';
import { NeedsLoginError } from '../src/errors.js';
import { BossAdapter } from '../src/platforms/boss.js';
import { JsonStore } from '../src/store.js';
import { createWorkflow } from '../src/workflow.js';

function tempDir() {
  return fs.mkdtempSync(path.join(process.cwd(), 'test', '.tmp-workflow-'));
}

function makeJob(id, overrides = {}) {
  return {
    id: `job51:${id}`,
    platform: 'job51',
    externalId: String(id),
    url: `https://example.test/job/${id}`,
    title: '前端开发工程师',
    company: '示例科技',
    salary: '20-30k',
    city: '上海',
    experience: '3-5年',
    degree: '本科',
    tags: ['React'],
    description: '负责 React 前端开发',
    recruiter: '',
    sourceKeyword: '前端开发',
    sourceUrl: 'https://example.test/search',
    status: 'new',
    ...overrides,
  };
}

function makeContext() {
  const logs = [];
  return {
    logs,
    log: (text) => logs.push(String(text)),
    cancelled: () => false,
    throwIfCancelled: () => {},
    sleep: async () => {},
  };
}

function setup({
  preferences = {},
  profile = {},
  adapter,
  browserManager = null,
  platformAdapters = null,
  bossExtensionBridge = null,
}) {
  const dir = tempDir();
  const store = new JsonStore(path.join(dir, 'jobpilot.json'));
  store.data.preferences = normalizePreferences({
    keywords: ['前端开发'],
    cities: ['上海'],
    platforms: ['job51'],
    mode: 'confirm',
    dailyLimit: 20,
    pagesPerPlatform: 1,
    minScore: 35,
    ...preferences,
  });
  store.data.profile = normalizeProfile({
    name: '张三',
    title: '前端开发工程师',
    years: '5',
    skills: 'React, Vue, TypeScript',
    ...profile,
  });
  store.save();
  const workflow = createWorkflow({
    store,
    dataDir: dir,
    browserManager: browserManager || {
      async page() {
        return {};
      },
    },
    logger: { debug() {} },
    platformAdapters: platformAdapters || { job51: adapter },
    bossExtensionBridge,
  });
  return { dir, store, workflow };
}

function fakeAdapter({ jobs = [], apply } = {}) {
  return {
    id: 'job51',
    name: '测试平台',
    async collect() {
      return typeof jobs === 'function' ? jobs() : jobs;
    },
    async apply(page, job, context) {
      if (apply) return apply(job, context);
      return { status: 'applied', message: '投递成功', greetingSent: false };
    },
  };
}

test('runSearchTask stores matches, filters by preferences, and deduplicates', async () => {
  const jobs = [
    makeJob(1),
    makeJob(2),
    makeJob(3, { title: '产品经理', description: '负责产品规划', tags: [], salary: '15-20k' }),
  ];
  const { dir, store, workflow } = setup({ adapter: fakeAdapter({ jobs }) });
  try {
    const ctx = makeContext();
    const first = await workflow.runSearchTask(ctx, { platformIds: ['job51'] });
    assert.equal(first.found, 2);
    assert.equal(first.added, 2);
    assert.equal(first.skipped, 1);
    assert.equal(store.data.jobs.length, 2);
    assert.equal(store.data.jobs[0].status, 'new');
    assert.ok(store.data.jobs[0].matchScore >= 35);

    const second = await workflow.runSearchTask(ctx, { platformIds: ['job51'] });
    assert.equal(second.found, 2);
    assert.equal(second.added, 0);
    assert.equal(second.updated, 2);
    assert.equal(store.data.jobs.length, 2);
    assert.ok(ctx.logs.some((line) => line.includes('搜索完成')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runSearchTask routes BOSS search through the browser extension bridge', async () => {
  let ensureBrowserCalls = 0;
  let playwrightPageCalls = 0;
  const searchCalls = [];
  const bridge = {
    isConnected: () => true,
    waitForConnection: async () => true,
    async search(options) {
      searchCalls.push(options);
      return {
        jobs: [
          {
            url: 'https://www.zhipin.com/job_detail/abc123.html',
            title: '前端开发工程师',
            company: '示例科技',
            salary: '20-30k',
            city: '西安',
            lines: ['3-5年', '本科', 'React'],
            cardText: '负责 React 前端开发',
          },
        ],
      };
    },
  };
  const { dir, store, workflow } = setup({
    preferences: { keywords: ['前端开发'], cities: ['西安'], platforms: ['boss'] },
    platformAdapters: { boss: new BossAdapter() },
    bossExtensionBridge: bridge,
    browserManager: {
      async ensureBossBrowser() {
        ensureBrowserCalls += 1;
      },
      async page() {
        playwrightPageCalls += 1;
        throw new Error('BOSS 搜索不应启动 Playwright 页面');
      },
    },
  });
  try {
    store.data.platforms.boss.loggedIn = 'confirmed';
    store.save();
    const ctx = makeContext();
    const result = await workflow.runSearchTask(ctx, { platformIds: ['boss'] });
    assert.equal(ensureBrowserCalls, 1);
    assert.equal(playwrightPageCalls, 0);
    assert.equal(searchCalls.length, 1);
    assert.match(searchCalls[0].url, /^https:\/\/www\.zhipin\.com\/web\/geek\/jobs\?/);
    assert.ok(store.data.jobs.some((job) => job.id === 'boss:abc123'));
    assert.equal(result.found, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runApplyTask routes BOSS apply through the browser extension bridge', async () => {
  let ensureBrowserCalls = 0;
  let playwrightPageCalls = 0;
  const applyCalls = [];
  const bridge = {
    isConnected: () => true,
    waitForConnection: async () => true,
    async apply(options) {
      applyCalls.push(options);
      return {
        status: 'applied',
        message: '已发起沟通并发送招呼语',
        greetingSent: true,
      };
    },
  };
  const { dir, store, workflow } = setup({
    preferences: { keywords: ['前端开发'], cities: ['西安'], platforms: ['boss'] },
    platformAdapters: { boss: new BossAdapter() },
    bossExtensionBridge: bridge,
    browserManager: {
      async ensureBossBrowser() {
        ensureBrowserCalls += 1;
      },
      async page() {
        playwrightPageCalls += 1;
        throw new Error('BOSS 投递不应启动 Playwright 页面');
      },
    },
  });
  try {
    store.data.platforms.boss.loggedIn = 'confirmed';
    store.data.jobs.push({
      ...makeJob('abc123', {
        id: 'boss:abc123',
        platform: 'boss',
        externalId: 'abc123',
        url: 'https://www.zhipin.com/job_detail/abc123.html',
        status: 'new',
        matchScore: 90,
        discoveredAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
      }),
    });
    store.save();
    const result = await workflow.runApplyTask(makeContext(), {
      jobIds: ['boss:abc123'],
      allowRetry: false,
    });
    assert.equal(ensureBrowserCalls, 1);
    assert.equal(playwrightPageCalls, 0);
    assert.equal(applyCalls.length, 1);
    assert.equal(applyCalls[0].url, 'https://www.zhipin.com/job_detail/abc123.html');
    assert.ok(applyCalls[0].greeting.includes('张三'));
    assert.equal(result.applied, 1);
    assert.equal(store.data.jobs.find((job) => job.id === 'boss:abc123').status, 'applied');
    assert.equal(store.data.applications.at(-1).status, 'applied');
    assert.equal(store.data.applications.at(-1).greetingSent, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runAutopilot in confirmation mode only searches', async () => {
  let applyCalls = 0;
  const { dir, store, workflow } = setup({
    preferences: { mode: 'confirm' },
    adapter: fakeAdapter({
      jobs: [makeJob(1)],
      apply: async () => {
        applyCalls += 1;
        return { status: 'applied', message: '投递成功', greetingSent: false };
      },
    }),
  });
  try {
    const result = await workflow.runAutopilot(makeContext());
    assert.equal(result.search.found, 1);
    assert.equal(result.apply, null);
    assert.equal(applyCalls, 0);
    assert.equal(store.data.applications.length, 0);
    assert.equal(store.data.jobs[0].status, 'new');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runAutopilot auto mode applies new jobs up to the daily limit', async () => {
  let applyCalls = 0;
  let lastGreeting = '';
  const { dir, store, workflow } = setup({
    preferences: { mode: 'auto', dailyLimit: 1 },
    adapter: fakeAdapter({
      jobs: [makeJob(1), makeJob(2), makeJob(3)],
      apply: async (job, context) => {
        applyCalls += 1;
        lastGreeting = context.greeting;
        return { status: 'applied', message: '投递成功', greetingSent: false };
      },
    }),
  });
  try {
    const result = await workflow.runAutopilot(makeContext());
    assert.equal(result.search.found, 3);
    assert.equal(result.apply.applied, 1);
    assert.equal(result.apply.dailyLimitReached, true);
    assert.equal(applyCalls, 1);
    assert.equal(store.data.applications.length, 1);
    assert.equal(store.data.applications[0].status, 'applied');
    assert.equal(store.data.jobs.filter((job) => job.status === 'applied').length, 1);
    assert.equal(store.data.jobs.filter((job) => job.status === 'new').length, 2);
    assert.ok(lastGreeting.includes('张三'));
    assert.ok(lastGreeting.includes('前端开发工程师'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('runApplyTask stops a platform on login interception', async () => {
  let applyCalls = 0;
  const { dir, store, workflow } = setup({
    adapter: fakeAdapter({
      jobs: [makeJob(1), makeJob(2)],
      apply: async () => {
        applyCalls += 1;
        throw new NeedsLoginError('需要登录 测试平台 后才能继续');
      },
    }),
  });
  try {
    const ctx = makeContext();
    await workflow.runSearchTask(ctx, { platformIds: ['job51'] });
    const ids = store.data.jobs.map((job) => job.id);
    await assert.rejects(
      () => workflow.runApplyTask(makeContext(), { jobIds: ids, allowRetry: false }),
      /需要登录/,
    );
    assert.equal(applyCalls, 1);
    assert.equal(store.data.applications.length, 1);
    assert.equal(store.data.applications[0].status, 'needs_attention');
    assert.equal(store.data.jobs.filter((job) => job.status === 'attention').length, 1);
    assert.equal(store.data.jobs.filter((job) => job.status === 'new').length, 1);
    assert.equal(store.data.platforms.job51.loggedIn, 'unknown');
    assert.ok(store.data.platforms.job51.lastError.includes('需要登录'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
