import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { once } from 'node:events';
import { BrowserManager } from '../src/browserManager.js';
import { BaseAdapter } from '../src/platforms/base.js';
import { adapters } from '../src/platforms/index.js';

const fixtureDir = path.join(process.cwd(), 'test', 'fixtures');
let server;
let base;

before(async () => {
  server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const fileName = path.basename(decodeURIComponent(url.pathname));
    const filePath = path.join(fixtureDir, fileName);
    if (!fs.existsSync(filePath)) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(fs.readFileSync(filePath));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(process.cwd(), 'test', `.tmp-e2e-${prefix}-`));
}

async function launchMockPage(t, dataDir) {
  const manager = new BrowserManager({ dataDir, store: null, logger: { debug() {} } });
  try {
    const page = await manager.page('job51', { headless: true });
    return { manager, page };
  } catch (error) {
    await manager.closeAll().catch(() => {});
    t.skip(`当前环境无法启动浏览器：${String(error.message).split('\n')[0]}`);
    return null;
  }
}

class MockDetailAdapter extends BaseAdapter {
  constructor() {
    super({ id: 'mock', name: 'Mock平台', short: 'M', brand: '#0f9f7a' });
    this.applyButtonSelectors = ['#apply-btn'];
    this.applyLabels = ['申请职位'];
    this.alreadyTexts = ['已投递', '继续沟通'];
    this.successTexts = ['投递成功', '已投递'];
    this.searchReadySelectors = [];
  }
}

class MockVerificationAdapter extends BaseAdapter {
  constructor() {
    super({ id: 'mockverify', name: 'Mock验证平台', short: 'MV', brand: '#9a6bff' });
    this.searchReadySelectors = [];
  }

  searchUrl() {
    return `${base}/mock-verify.html`;
  }

  async extractJobs() {
    return [
      {
        url: `${base}/job_detail/mock-verify-1.html`,
        title: '前端开发工程师',
        company: '示例科技',
        salary: '20-30k',
        city: '北京',
      },
    ];
  }

  async handleVerification(page, error, control) {
    await this.waitForVerificationClearance(page, control, {
      timeoutMs: 15000,
      readyCheck: (info) => info.url.includes('/mock-results.html'),
    });
  }
}

test('BossAdapter uses the current BOSS search results route', () => {
  const url = adapters.boss.searchUrl({ keyword: '后端开发', city: '西安', page: 1 });
  assert.match(url, /^https:\/\/www\.zhipin\.com\/web\/geek\/jobs\?/);
  assert.match(url, /city=101110100/);
  assert.match(url, /query=%E5%90%8E%E7%AB%AF%E5%BC%80%E5%8F%91/);
  assert.equal(adapters.boss.isSearchUrl('https://www.zhipin.com/web/geek/jobs?query=x'), true);
  assert.equal(
    adapters.boss.isSearchUrl('https://www.zhipin.com/web/geek/jobs?query=x&_security_check=5_1'),
    false,
  );
  assert.equal(adapters.boss.isSearchUrl('https://www.zhipin.com/'), false);
});

test('BossAdapter infers company and city from BOSS search card text', () => {
  const job = adapters.boss.toJob(
    {
      url: 'https://www.zhipin.com/job_detail/test-1.html',
      title: '后端开发',
      lines: ['后端开发', '-K·薪', '经验不限', '本科', '上海万宝盛华信息科技', '西安·雁塔区·鱼化寨'],
    },
    '后端开发',
  );
  assert.equal(job.company, '上海万宝盛华信息科技');
  assert.equal(job.city, '西安·雁塔区·鱼化寨');
  assert.equal(job.experience, '经验不限');
  assert.equal(job.degree, '本科');
  const fallbackJob = adapters.boss.toJob(
    {
      url: 'https://www.zhipin.com/job_detail/test-2.html',
      title: '后端开发',
      lines: ['后端开发', '15-25K', '经验不限', '本科', '西安·雁塔区·鱼化寨'],
      cardText: '后端开发 15-25K 经验不限 本科 上海万宝盛华信息科技 西安·雁塔区·鱼化寨',
    },
    '后端开发',
  );
  assert.equal(fallbackJob.company, '上海万宝盛华信息科技');
  assert.equal(fallbackJob.city, '西安·雁塔区·鱼化寨');
});

test('BaseAdapter waits for manual verification and then continues collecting', async (t) => {
  const dataDir = tempDir('verify');
  const launched = await launchMockPage(t, dataDir);
  if (!launched) return;
  try {
    const adapter = new MockVerificationAdapter();
    const logs = [];
    const jobs = await adapter.collect(
      launched.page,
      { keyword: '前端开发', city: '北京', page: 1 },
      {
        visible: true,
        log: (text) => logs.push(text),
        cancelled: () => false,
        throwIfCancelled: () => {},
      },
    );
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].title, '前端开发工程师');
    assert.match(launched.page.url(), /mock-results\.html/);
    assert.ok(logs.some((line) => line.includes('需要你在浏览器窗口中完成安全验证')));
    assert.ok(logs.some((line) => line.includes('页面已恢复')));
    await assert.rejects(
      () => adapters.boss.extractJobs(launched.page),
      (error) => error.name === 'NeedsAttentionError' && error.kind === 'verification',
    );
  } finally {
    await launched.manager.closeAll().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('BaseAdapter clicks apply, confirms the dialog, and detects success', async (t) => {
  const dataDir = tempDir('base');
  const launched = await launchMockPage(t, dataDir);
  if (!launched) return;
  try {
    const adapter = new MockDetailAdapter();
    const job = {
      id: 'mock:1',
      platform: 'mock',
      externalId: '1',
      title: '前端开发工程师',
      url: `${base}/mock-base-detail.html`,
    };
    const result = await adapter.apply(launched.page, job, {
      greeting: '您好',
      prefs: { autoUploadResume: false },
      takeScreenshot: async () => null,
    });
    assert.equal(result.status, 'applied');
    assert.equal(await launched.page.locator('#apply-btn').innerText(), '已投递');
    assert.equal(await launched.page.locator('#toast').innerText(), '投递成功');
  } finally {
    await launched.manager.closeAll().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Job51Adapter applies from a search-result card and confirms the dialog', async (t) => {
  const dataDir = tempDir('job51');
  const launched = await launchMockPage(t, dataDir);
  if (!launched) return;
  try {
    const adapter = adapters.job51;
    const job = {
      id: 'job51:999',
      platform: 'job51',
      externalId: '999',
      title: '前端开发工程师',
      company: '示例科技',
      url: `${base}/mock-51job.html`,
      sourceUrl: `${base}/mock-51job.html`,
      sourceKeyword: '前端开发',
      city: '北京',
    };
    const result = await adapter.apply(launched.page, job, {
      greeting: '您好，我想进一步了解这个岗位。',
      prefs: { autoUploadResume: false },
      takeScreenshot: async () => null,
    });
    assert.equal(result.status, 'applied');
    assert.equal(result.message, '投递成功');
    assert.equal(await launched.page.locator('#apply-btn').innerText(), '已投递');
  } finally {
    await launched.manager.closeAll().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Job51Adapter opens a chat popup and sends the greeting', async (t) => {
  const dataDir = tempDir('job51chat');
  const launched = await launchMockPage(t, dataDir);
  if (!launched) return;
  try {
    const adapter = adapters.job51;
    const greeting = '您好，我是张三，有5年前端开发经验。';
    const job = {
      id: 'job51:1000',
      platform: 'job51',
      externalId: '1000',
      title: '前端开发工程师',
      company: '示例科技',
      url: `${base}/mock-51job-chat.html`,
      sourceUrl: `${base}/mock-51job-chat.html`,
      sourceKeyword: '前端开发',
      city: '北京',
    };
    const result = await adapter.apply(launched.page, job, {
      greeting,
      prefs: { autoUploadResume: false },
      takeScreenshot: async () => null,
    });
    assert.equal(result.status, 'applied');
    assert.equal(result.greetingSent, true);
    const chatPage = launched.manager.sessions
      .get('job51')
      .context.pages()
      .find((page) => page.url().includes('mock-chat.html'));
    assert.ok(chatPage, '未找到聊天页面');
    assert.equal(await chatPage.locator('#messages').innerText(), greeting);
  } finally {
    await launched.manager.closeAll().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
