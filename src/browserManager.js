import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { UserFacingError } from './errors.js';
import { PLATFORM_META } from './platforms/meta.js';
import { sleep } from './utils.js';

const KEEP_ALIVE_PAGE_URL = `data:text/html;charset=utf-8,${encodeURIComponent(
  '<!doctype html><html><head><meta charset="utf-8"><title>JobPilot 登录会话</title></head><body style="margin:0;font-family:Segoe UI,Microsoft YaHei,sans-serif;background:#0f201a;color:#eafff6;display:grid;place-items:center;min-height:100vh"><div style="max-width:560px;padding:32px;text-align:center"><h1 style="font-size:24px">登录会话已连接到 JobPilot</h1><p style="line-height:1.8;color:#b9d4c9">这个 Chrome 窗口会保留登录状态，并在你开始搜索或投递时被复用。<br>任务运行期间请不要关闭这个窗口。</p></div></body></html>',
)}`;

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

function resolveBrowserExecutable() {
  const explicit = process.env.JOBPILOT_BROWSER_PATH;
  if (explicit && fs.existsSync(explicit)) return explicit;

  const channel = process.env.JOBPILOT_CHANNEL;
  if (channel === 'chromium') {
    try {
      const bundled = chromium.executablePath();
      if (bundled && fs.existsSync(bundled)) return bundled;
    } catch {
      // 继续尝试系统 Chrome。
    }
  }

  const candidates = [];
  if (process.platform === 'win32') {
    for (const envName of ['PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA']) {
      const base = process.env[envName];
      if (base) candidates.push(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    candidates.push(path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'));
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
    );
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch {
    // 没有可用的打包浏览器。
  }
  return '';
}

function runCommand(file, args, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok, code = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, code });
    };
    let child;
    try {
      child = spawn(file, args, { stdio: 'ignore', windowsHide: true });
    } catch {
      resolve({ ok: false, code: null });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // 忽略清理失败。
      }
      finish(false, null);
    }, timeoutMs);
    child.once('error', () => finish(false, null));
    child.once('exit', (code) => finish(code === 0, code));
  });
}

function waitForProcessExit(child, timeoutMs) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      resolve(exited);
    };
    const onExit = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('exit', onExit);
  });
}

function waitForSpawn(child) {
  return new Promise((resolve, reject) => {
    let settled = false;
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

async function waitForDevToolsPort(portFile, child, timeoutMs = 15000) {
  let spawnError = null;
  const onError = (error) => {
    spawnError = error;
  };
  child.once('error', onError);
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error('Chrome 在启动后立即退出');
      }
      if (fs.existsSync(portFile)) {
        const port = Number(
          String(fs.readFileSync(portFile, 'utf8'))
            .trim()
            .split(/\r?\n/)[0],
        );
        if (Number.isInteger(port) && port > 0) return port;
      }
      await sleep(150);
    }
    throw new Error('等待 Chrome 调试端口超时');
  } finally {
    child.off('error', onError);
  }
}

export class BrowserManager {
  constructor({ dataDir, store, logger = console }) {
    this.dataDir = dataDir;
    this.store = store;
    this.logger = logger;
    this.sessions = new Map();
    this.loginWindows = new Map();
    this.nativeWindows = new Map();
  }

  isOpen(platformId) {
    return (
      this.sessions.has(platformId) ||
      this.loginWindows.has(platformId) ||
      this.nativeWindows.has(platformId)
    );
  }

  openIds() {
    return [
      ...new Set([
        ...this.sessions.keys(),
        ...this.loginWindows.keys(),
        ...this.nativeWindows.keys(),
      ]),
    ];
  }

  isHeadless(platformId) {
    if (this.loginWindows.has(platformId) || this.nativeWindows.has(platformId)) return false;
    return this.sessions.get(platformId)?.headless ?? null;
  }

  isLoginPending(platformId) {
    return this.loginWindows.has(platformId);
  }

  async #launch(platformId, headless) {
    const userDataDir = path.join(this.dataDir, 'browser', platformId);
    fs.mkdirSync(userDataDir, { recursive: true });
    const chromiumSandbox = process.env.JOBPILOT_NO_SANDBOX !== '1';
    const baseOptions = {
      headless,
      chromiumSandbox,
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
    const session = { platformId, context, browser: null, headless, kind: 'persistent' };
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
    if (this.loginWindows.has(platformId)) {
      throw new UserFacingError('请先完成登录确认或关闭登录窗口，再开始浏览器任务');
    }
    if (platformId === 'boss' && this.nativeWindows.has(platformId)) {
      const entry = this.nativeWindows.get(platformId);
      this.nativeWindows.delete(platformId);
      await this.#terminateLoginWindow(entry);
    }
    const existing = this.sessions.get(platformId);
    if (existing) {
      if (visible && existing.headless) {
        await this.#closeSession(platformId);
      } else {
        return existing.context;
      }
    }
    const session = await this.#launch(platformId, visible ? false : headless);
    return session.context;
  }

  async #pageForSession(session) {
    const context = session.context;
    const pages = context.pages().filter((page) => !page.isClosed());
    const httpPage = pages.find((page) => /^https?:/i.test(page.url()));
    const otherPage = pages.find(
      (page) => page.url() && page.url() !== 'about:blank' && !page.url().startsWith('data:'),
    );
    const anyVisiblePage = pages.find((page) => page.url() && page.url() !== 'about:blank');
    return httpPage || otherPage || anyVisiblePage || pages[0] || context.newPage();
  }

  async page(platformId, { headless = false } = {}) {
    const context = await this.ensureContext(platformId, { headless });
    const session = this.sessions.get(platformId);
    return this.#pageForSession(session || { context });
  }

  async #launchLoginWindow(platformId, loginUrl) {
    const dataDir = path.join(this.dataDir, 'browser', platformId);
    fs.mkdirSync(dataDir, { recursive: true });
    const executablePath = resolveBrowserExecutable();
    if (!executablePath) {
      throw new UserFacingError(
        '未找到可用于登录的 Chrome；请安装 Google Chrome，或运行 npx playwright install chromium 后重试',
      );
    }
    const portFile = path.join(dataDir, 'DevToolsActivePort');
    try {
      fs.rmSync(portFile, { force: true });
    } catch {
      // 忽略无法删除的旧端口文件。
    }
    const args = [
      `--user-data-dir=${dataDir}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--lang=zh-CN',
      '--disable-search-engine-choice-screen',
      loginUrl,
      KEEP_ALIVE_PAGE_URL,
    ];
    let child;
    try {
      child = spawn(executablePath, args, {
        stdio: 'ignore',
        windowsHide: false,
        detached: process.platform !== 'win32',
      });
    } catch (error) {
      throw new UserFacingError(`登录窗口启动失败：${error.message.slice(0, 200)}`);
    }
    const entry = {
      platformId,
      process: child,
      port: null,
      endpoint: '',
      startedAt: Date.now(),
    };
    this.loginWindows.set(platformId, entry);
    child.on('error', () => {
      if (this.loginWindows.get(platformId) === entry) {
        this.loginWindows.delete(platformId);
      }
    });
    child.once('exit', () => {
      if (this.loginWindows.get(platformId) === entry) {
        this.loginWindows.delete(platformId);
      }
    });
    try {
      const port = await waitForDevToolsPort(portFile, child, 15000);
      entry.port = port;
      entry.endpoint = `http://127.0.0.1:${port}`;
      return entry;
    } catch (error) {
      if (this.loginWindows.get(platformId) === entry) {
        this.loginWindows.delete(platformId);
      }
      await this.#terminateLoginWindow(entry);
      throw new UserFacingError(
        `登录窗口启动失败：${error.message.slice(0, 160)}。若浏览器配置目录正被其他 Chrome 窗口使用，请先关闭它再重试`,
      );
    }
  }

  async #launchBossWindow(url, { pending = false } = {}) {
    const platformId = 'boss';
    const dataDir = path.join(this.dataDir, 'browser', platformId);
    fs.mkdirSync(dataDir, { recursive: true });
    const executablePath = resolveBrowserExecutable();
    if (!executablePath) {
      throw new UserFacingError(
        '未找到可用于 BOSS直聘 的 Chrome；请安装 Google Chrome 后重试',
      );
    }
    const args = [
      `--user-data-dir=${dataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--lang=zh-CN',
      '--disable-search-engine-choice-screen',
      url,
      KEEP_ALIVE_PAGE_URL,
    ];
    let child;
    try {
      child = spawn(executablePath, args, {
        stdio: 'ignore',
        windowsHide: false,
        detached: process.platform !== 'win32',
      });
    } catch (error) {
      throw new UserFacingError(`BOSS直聘 浏览器启动失败：${error.message.slice(0, 200)}`);
    }
    const entry = {
      platformId,
      process: child,
      startedAt: Date.now(),
      kind: 'native',
    };
    const target = pending ? this.loginWindows : this.nativeWindows;
    target.set(platformId, entry);
    const cleanup = () => {
      if (target.get(platformId) === entry) target.delete(platformId);
    };
    child.on('error', cleanup);
    child.once('exit', cleanup);
    try {
      await waitForSpawn(child);
      return entry;
    } catch (error) {
      cleanup();
      throw new UserFacingError(`BOSS直聘 浏览器启动失败：${error.message.slice(0, 200)}`);
    }
  }

  async ensureBossBrowser() {
    const platformId = 'boss';
    if (this.loginWindows.has(platformId)) {
      throw new UserFacingError('请先完成 BOSS直聘 登录确认，或关闭登录窗口后再开始任务');
    }
    const existing = this.nativeWindows.get(platformId);
    if (existing) return existing;
    if (this.sessions.has(platformId)) await this.#closeSession(platformId);
    return this.#launchBossWindow(PLATFORM_META.boss.homepage, { pending: false });
  }

  async focus(platformId) {
    const entry = this.nativeWindows.get(platformId) || this.loginWindows.get(platformId);
    if (!entry) return false;
    if (process.platform !== 'win32') return true;
    const pid = Number(entry.process?.pid);
    if (!Number.isInteger(pid) || pid <= 0) return false;
    const result = await runCommand(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$ws = New-Object -ComObject WScript.Shell; $null = $ws.AppActivate(${pid})`,
      ],
      5000,
    );
    return result.ok;
  }

  async openBossBrowser() {
    const platformId = 'boss';
    if (this.loginWindows.has(platformId) || this.nativeWindows.has(platformId)) {
      await this.focus(platformId);
      return { reused: true };
    }
    if (this.sessions.has(platformId)) await this.#closeSession(platformId);
    const confirmed = this.store?.data?.platforms?.[platformId]?.loggedIn === 'confirmed';
    if (confirmed) {
      await this.#launchBossWindow(PLATFORM_META.boss.homepage, { pending: false });
    } else {
      await this.#launchBossWindow(PLATFORM_META.boss.loginUrl, { pending: true });
    }
    await this.focus(platformId);
    return { reused: false };
  }

  async #terminateLoginWindow(entry) {
    const child = entry.process;
    if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === 'win32') {
      const graceful = await runCommand(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `$p = Get-Process -Id ${Number(child.pid)} -ErrorAction SilentlyContinue; if ($p) { $null = $p.CloseMainWindow(); if (-not $p.WaitForExit(6000)) { exit 7 } }`,
        ],
        8000,
      );
      if (graceful.ok) {
        await waitForProcessExit(child, 1000);
        return;
      }
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          // 忽略关闭失败。
        }
      }
      if (await waitForProcessExit(child, 5000)) return;
    }
    if (process.platform === 'win32') {
      await runCommand('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], 6000);
    } else {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // 忽略强制关闭失败。
        }
      }
    }
    await waitForProcessExit(child, 1500);
  }

  async #closeSession(platformId) {
    const session = this.sessions.get(platformId);
    if (!session) return false;
    this.sessions.delete(platformId);
    if (session.browser) {
      await session.browser.close().catch(() => {});
    } else {
      await session.context.close().catch(() => {});
    }
    return true;
  }

  async openLogin(platformId) {
    const meta = PLATFORM_META[platformId];
    if (!meta) throw new UserFacingError('未知平台');
    if (this.loginWindows.has(platformId)) {
      if (platformId === 'boss') await this.focus(platformId);
      return { reused: true, page: null };
    }
    const confirmed = this.store?.data?.platforms?.[platformId]?.loggedIn === 'confirmed';
    if (platformId === 'boss' && this.nativeWindows.has(platformId)) {
      if (!confirmed) {
        const entry = this.nativeWindows.get(platformId);
        this.nativeWindows.delete(platformId);
        this.loginWindows.set(platformId, entry);
      }
      await this.focus(platformId);
      return { reused: true, page: null };
    }
    const existing = this.sessions.get(platformId);
    if (existing && confirmed && !existing.headless) {
      const page = await this.#pageForSession(existing);
      await page.bringToFront().catch(() => {});
      return { reused: true, page };
    }
    if (existing) await this.#closeSession(platformId);
    if (platformId === 'boss') {
      await this.#launchBossWindow(meta.loginUrl, { pending: true });
      return { reused: false, page: null };
    }
    await this.#launchLoginWindow(platformId, meta.loginUrl);
    return { reused: false, page: null };
  }

  async confirmLogin(platformId) {
    if (!PLATFORM_META[platformId]) throw new UserFacingError('未知平台');
    const entry = this.loginWindows.get(platformId);
    if (!entry) {
      throw new UserFacingError('登录窗口不存在或已关闭，请重新打开登录窗口');
    }
    if (entry.process.exitCode !== null || entry.process.signalCode !== null) {
      this.loginWindows.delete(platformId);
      throw new UserFacingError('登录窗口已关闭，请重新打开登录窗口');
    }
    if (platformId === 'boss' && entry.kind === 'native') {
      this.loginWindows.delete(platformId);
      this.nativeWindows.set(platformId, entry);
      return { kind: 'native', platformId };
    }
    let browser;
    try {
      browser = await chromium.connectOverCDP(entry.endpoint);
    } catch (error) {
      if (entry.process.exitCode !== null || entry.process.signalCode !== null) {
        this.loginWindows.delete(platformId);
      }
      throw new UserFacingError(`连接登录窗口失败：${error.message.slice(0, 180)}`);
    }
    const context = browser.contexts()[0];
    if (!context) {
      await browser.close().catch(() => {});
      throw new UserFacingError('登录窗口中没有可用的页面，请重新打开登录窗口');
    }
    context.setDefaultTimeout(20000);
    const session = { platformId, context, browser, headless: false, kind: 'cdp' };
    this.sessions.set(platformId, session);
    this.loginWindows.delete(platformId);
    browser.on('disconnected', () => {
      if (this.sessions.get(platformId) === session) {
        this.sessions.delete(platformId);
      }
    });
    return session;
  }

  async openUrl(platformId, url) {
    if (!PLATFORM_META[platformId]) throw new UserFacingError('未知平台');
    if (this.loginWindows.has(platformId)) {
      throw new UserFacingError('登录窗口尚未确认，请先完成登录确认或关闭登录窗口');
    }
    const context = await this.ensureContext(platformId, { visible: true });
    const page = await context.newPage();
    void page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
    await page.bringToFront().catch(() => {});
    return page;
  }

  async close(platformId) {
    let closed = false;
    for (const map of [this.loginWindows, this.nativeWindows]) {
      const entry = map.get(platformId);
      if (!entry) continue;
      map.delete(platformId);
      await this.#terminateLoginWindow(entry);
      closed = true;
    }
    if (await this.#closeSession(platformId)) closed = true;
    return closed;
  }

  async closeAll() {
    const ids = this.openIds();
    await Promise.all(ids.map((id) => this.close(id)));
  }
}
