import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';
import { NeedsAttentionError, NeedsLoginError, UserFacingError } from './errors.js';

const SOCKET_PATH = '/api/boss-extension/ws';
const PING_INTERVAL_MS = 15000;
const CANCEL_POLL_MS = 500;
const DEFAULT_TIMEOUT_MS = 300000;
const EXTENSION_TIMEOUT_MS = 240000;

export class BossExtensionBridge extends EventEmitter {
  constructor({ logger = console, extensionDir = '' } = {}) {
    super();
    this.logger = logger;
    this.extensionDir = extensionDir;
    this.clients = new Map();
    this.wss = null;
    this.onUpgrade = null;
    this.active = null;
  }

  attach(server) {
    if (this.wss) return;
    const wss = new WebSocketServer({ noServer: true });
    this.wss = wss;
    this.onUpgrade = (request, socket, head) => {
      let pathname = '';
      try {
        pathname = new URL(request.url, 'http://127.0.0.1').pathname;
      } catch {
        socket.destroy();
        return;
      }
      if (pathname !== SOCKET_PATH) {
        socket.destroy();
        return;
      }
      const origin = request.headers.origin || '';
      if (origin && !origin.startsWith('chrome-extension://')) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => this.handleConnection(ws, request));
    };
    server.on('upgrade', this.onUpgrade);
  }

  handleConnection(ws, request = {}) {
    const client = {
      ws,
      origin: request.headers?.origin || '',
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      ready: false,
      clientId: '',
      version: '',
      pingTimer: null,
    };
    this.clients.set(ws, client);
    ws.on('message', (data) => this.handleMessage(client, data));
    ws.on('close', () => this.handleClose(client));
    ws.on('error', () => {});
    client.pingTimer = setInterval(() => {
      this.send(ws, { type: 'ping', id: crypto.randomUUID() });
    }, PING_INTERVAL_MS);
    client.pingTimer.unref?.();
    this.send(ws, { type: 'server-hello', app: 'JobPilot' });
  }

  handleMessage(client, data) {
    client.lastSeenAt = Date.now();
    let message;
    try {
      message = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'hello') {
      client.clientId = String(message.clientId || '');
      client.version = String(message.version || '');
      if (!client.ready) {
        client.ready = true;
        this.emit('connected');
      }
      this.logger?.debug?.(
        `[BOSS扩展] 已连接 ${client.clientId || 'unknown'} (v${client.version || '?'})`,
      );
      return;
    }
    if (message.type === 'pong') return;
    if (message.type === 'status') {
      if (this.active && this.active.id === message.id && typeof message.message === 'string') {
        this.active.log?.(message.message);
      }
      return;
    }
    if (message.type === 'result') {
      this.handleResult(message);
    }
  }

  handleClose(client) {
    if (client.pingTimer) clearInterval(client.pingTimer);
    this.clients.delete(client.ws);
    if (client.ready) this.emit('disconnected');
    if (this.active && this.active.ws === client.ws) {
      this.failActive(
        new NeedsAttentionError('BOSS直聘 浏览器窗口已关闭，请重新打开 BOSS 浏览器后重试', {
          kind: 'site',
        }),
      );
    }
  }

  handleResult(message) {
    if (!this.active || this.active.id !== message.id) return;
    const active = this.active;
    this.clearActive();
    const result =
      message.result && typeof message.result === 'object' ? message.result : {};
    if (message.ok) {
      if (active.type === 'boss.search') {
        active.resolve({
          jobs: Array.isArray(result.jobs) ? result.jobs : [],
          finalUrl: String(result.finalUrl || ''),
        });
      } else {
        active.resolve(result);
      }
      return;
    }
    const kind = message.error?.kind || 'site';
    const defaultMessage = active.type === 'boss.apply' ? 'BOSS直聘 投递失败' : 'BOSS直聘 搜索失败';
    const text = String(message.error?.message || defaultMessage).slice(0, 600);
    if (kind === 'login') {
      active.reject(new NeedsLoginError(text));
    } else {
      active.reject(
        new NeedsAttentionError(text, {
          kind: kind === 'verification' ? 'verification' : kind === 'job' ? 'job' : 'site',
        }),
      );
    }
  }

  send(ws, message) {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  connectedClients() {
    return [...this.clients.values()].filter((client) => client.ready && client.ws.readyState === 1);
  }

  isConnected() {
    return this.connectedClients().length > 0;
  }

  waitForConnection(timeoutMs = 20000) {
    if (this.isConnected()) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        this.off('connected', onConnected);
      };
      const onConnected = () => {
        if (!this.isConnected()) return;
        cleanup();
        resolve(true);
      };
      const timer = setTimeout(() => {
        cleanup();
        const where = this.extensionDir ? `（扩展目录：${this.extensionDir}）` : '';
        reject(
          new NeedsAttentionError(
            `BOSS直聘 浏览器助手未连接${where}。请在这个 BOSS 专用 Chrome 中打开 chrome://extensions，开启开发者模式并加载扩展目录后重试`,
            { kind: 'site' },
          ),
        );
      }, timeoutMs);
      this.on('connected', onConnected);
    });
  }

  runCommand({
    type,
    payload,
    log,
    throwIfCancelled,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    timeoutMessage = '等待 BOSS直聘 返回结果超时，请稍后重试',
    sendErrorMessage = '无法向 BOSS 浏览器助手发送任务，请重启 BOSS 浏览器后重试',
  }) {
    if (this.active) {
      throw new UserFacingError('BOSS 浏览器正在执行上一条任务，请稍后再试');
    }
    const clients = this.connectedClients();
    if (!clients.length) {
      throw new NeedsAttentionError(
        'BOSS直聘 浏览器助手尚未连接，请先在 BOSS 专用 Chrome 中安装扩展后重试',
        { kind: 'site' },
      );
    }
    const client = clients[0];
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const active = {
        id,
        type,
        ws: client.ws,
        resolve,
        reject,
        log,
        throwIfCancelled,
        timeoutMessage,
        sendErrorMessage,
        timer: null,
        cancelTimer: null,
      };
      this.active = active;
      active.timer = setTimeout(() => {
        if (this.active !== active) return;
        this.clearActive();
        this.send(client.ws, { type: 'cancel', id });
        reject(new NeedsAttentionError(timeoutMessage, { kind: 'site' }));
      }, timeoutMs);
      if (typeof throwIfCancelled === 'function') {
        active.cancelTimer = setInterval(() => {
          try {
            throwIfCancelled();
          } catch (error) {
            if (this.active !== active) return;
            this.clearActive();
            this.send(client.ws, { type: 'cancel', id });
            reject(error);
          }
        }, CANCEL_POLL_MS);
      }
      const sent = this.send(client.ws, {
        type: 'command',
        id,
        command: {
          type,
          ...payload,
          timeoutMs: EXTENSION_TIMEOUT_MS,
        },
      });
      if (!sent) {
        this.clearActive();
        reject(new NeedsAttentionError(sendErrorMessage, { kind: 'site' }));
      }
    });
  }

  search({
    url,
    keyword = '',
    city = '',
    page = 1,
    log,
    throwIfCancelled,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }) {
    return this.runCommand({
      type: 'boss.search',
      payload: { url, keyword, city, page },
      log,
      throwIfCancelled,
      timeoutMs,
      timeoutMessage: '等待 BOSS直聘 返回搜索结果超时，请稍后重试',
      sendErrorMessage: '无法向 BOSS 浏览器助手发送搜索任务，请重启 BOSS 浏览器后重试',
    });
  }

  apply({
    url,
    greeting = '',
    log,
    throwIfCancelled,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }) {
    return this.runCommand({
      type: 'boss.apply',
      payload: { url, greeting },
      log,
      throwIfCancelled,
      timeoutMs,
      timeoutMessage: '等待 BOSS直聘 返回投递结果超时，请稍后重试',
      sendErrorMessage: '无法向 BOSS 浏览器助手发送投递任务，请重启 BOSS 浏览器后重试',
    });
  }

  failActive(error) {
    if (!this.active) return;
    const active = this.active;
    this.clearActive();
    active.reject(error);
  }

  clearActive() {
    if (!this.active) return;
    if (this.active.timer) clearTimeout(this.active.timer);
    if (this.active.cancelTimer) clearInterval(this.active.cancelTimer);
    this.active = null;
  }

  close() {
    this.clearActive();
    for (const client of this.clients.values()) {
      if (client.pingTimer) clearInterval(client.pingTimer);
      try {
        client.ws.close();
      } catch {
        // 忽略关闭失败。
      }
    }
    this.clients.clear();
    try {
      this.wss?.close();
    } catch {
      // 忽略关闭失败。
    }
    this.wss = null;
  }
}
