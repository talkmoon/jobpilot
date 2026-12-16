import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { UserFacingError } from './errors.js';
import { PLATFORM_META } from './platforms/meta.js';

function isMissingBrowserError(error) {
  return /(?:Chromium distribution .* is not found|Executable doesn't exist|spawn ENOENT|not found at)/i.test(
    error?.message || '',
  );
}

function describeLaunchError(error) {
  const message = error?.message || String(error);
  if (/ProcessSingleton|SingletonLock|already in use|user data directory/i.test(message)) {
    return '浏览器配置目录正被占用：请先关闭 JobPilot 打开的浏览器窗口，然后再试';
  }
  if (isMissingBrowserError(error)) {
    return '未找到可用的 Chrome；请安装 Google Chrome，或运行 npx playwright install chromium 后重试';
  }
  if (/EPERM|EACCES/i.test(message)) {
    return '浏览器启动被系统权限拦截；请尝试关闭安全软件拦截，或在正常桌面环境中启动本工具';
  }
  return `浏览器启动失败：${message.slice(0, 240)}`;
}

export class BrowserManager {
  constructor({ dataDir, store, logger = console }) {
    this.dataDir = dataDir;
    this.store = store;
    this.logger = logger;
    this.sessions = new Map();
  }

  isOpen(platformId) {
    return this.sessions.has(platformId);
  }

  openIds() {
    return [...this.sessions.keys()];
  }

  isHeadless(platformId) {
    return this.sessions.get(platformId)?.headless ?? null;
  }

  isLoginPending(platformId) {
    return Boolean(this.sessions.get(platformId)?.loginPending);
  }

  async #launch(platformId, headless) {
    const userDataDir = path.join(this.dataDir, 'browser', platformId);
    fs.mkdirSync(userDataDir, { recursive: true });
    const baseOptions = {
      headless,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
      args: ['--lang=zh-CN'],
    };
    const executablePath = process.env.JOBPILOT_BROWSER_PATH;
    const channel = process.env.JOBPILOT_CHANNEL;
    const attempt = (extra = {}) =>
      chromium.launchPersistentContext(userDataDir, { ...baseOptions, ...extra });

    let context;
    try {
      if (executablePath) {
        context = await attempt({ executablePath });
      } else if (channel && channel !== 'chromium') {
        context = await attempt({ channel });
      } else if (channel === 'chromium') {
        context = await attempt({});
      } else {
        try {
          context = await attempt({ channel: 'chrome' });
        } catch (error) {
          if (!isMissingBrowserError(error)) throw error;
          context = await attempt({});
        }
      }
    } catch (error) {
      throw new UserFacingError(describeLaunchError(error));
    }

    context.setDefaultTimeout(20000);
    const session = { platformId, context, headless, loginPending: false };
    this.sessions.set(platformId, session);
    context.on('close', () => {
      if (this.sessions.get(platformId) === session) {
        this.sessions.delete(platformId);
      }
    });
    return session;
  }

  async ensureContext(platformId, { headless = false, visible = false } = {}) {
    if (!PLATFORM_META[platformId]) throw new Error(`未知平台：${platformId}`);
    const existing = this.sessions.get(platformId);
    if (existing) {
      if (visible && existing.headless) {
        await this.close(platformId);
      } else {
        return existing.context;
      }
    }
    const session = await this.#launch(platformId, visible ? false : headless);
    return session.context;
  }

  async page(platformId, { headless = false } = {}) {
    const context = await this.ensureContext(platformId, { headless });
    const pages = context.pages().filter((page) => !page.isClosed());
    const usable = pages.find((page) => page.url() && page.url() !== 'about:blank') || pages[0];
    return usable || context.newPage();
  }

  async openLogin(platformId) {
    const meta = PLATFORM_META[platformId];
    if (!meta) throw new UserFacingError('未知平台');
    const existing = this.sessions.get(platformId);
    if (existing && !existing.headless) {
      const pages = existing.context.pages().filter((item) => !item.isClosed());
      const page = pages.find((item) => item.url() && item.url() !== 'about:blank') || pages[0];
      if (page) {
        if (this.store?.data?.platforms?.[platformId]?.loggedIn !== 'confirmed') {
          existing.loginPending = true;
        }
        await page.bringToFront().catch(() => {});
        return { page, reused: true };
      }
    }
    if (existing) await this.close(platformId);
    const context = await this.ensureContext(platformId, { visible: true });
    const session = this.sessions.get(platformId);
    if (session) session.loginPending = true;
    const target = context.pages().find((item) => !item.isClosed()) || (await context.newPage());
    void target.goto(meta.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await target.bringToFront().catch(() => {});
    return { page: target, reused: false };
  }

  async openUrl(platformId, url) {
    if (!PLATFORM_META[platformId]) throw new UserFacingError('未知平台');
    const context = await this.ensureContext(platformId, { visible: true });
    const page = await context.newPage();
    void page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page.bringToFront().catch(() => {});
    return page;
  }

  async close(platformId) {
    const session = this.sessions.get(platformId);
    if (!session) return false;
    this.sessions.delete(platformId);
    await session.context.close().catch(() => {});
    return true;
  }

  async closeAll() {
    const ids = [...this.sessions.keys()];
    await Promise.all(ids.map((id) => this.close(id)));
  }
}
