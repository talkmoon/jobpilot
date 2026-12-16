importScripts('config.js');

const DEFAULT_PORTS = Array.from({ length: 11 }, (_, index) => 3210 + index);
const RECONNECT_ALARM = 'jobpilot-reconnect';
const RECONNECT_DELAY_MS = 3000;

let clientId = null;
let ws = null;
let connecting = false;
let preferredPort = null;
let reconnectTimer = null;
let current = null;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extensionError(kind, message) {
  const error = new Error(message);
  error.kind = kind;
  return error;
}

function sendSocket(message) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

async function getClientId() {
  if (clientId) return clientId;
  const stored = await chrome.storage.local.get('clientId');
  clientId = stored.clientId || crypto.randomUUID();
  if (stored.clientId !== clientId) await chrome.storage.local.set({ clientId });
  return clientId;
}

function candidatePorts() {
  const configured = Number(self.JOBPILOT_SERVER_PORT);
  if (Number.isInteger(configured) && configured > 0) return [configured];
  const ports = [];
  if (preferredPort) ports.push(preferredPort);
  for (const port of DEFAULT_PORTS) {
    if (!ports.includes(port)) ports.push(port);
  }
  return ports;
}

function trySocket(port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let socket;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!result) {
        try {
          socket?.close();
        } catch {
          // 忽略关闭失败。
        }
      }
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      socket = new WebSocket(`ws://127.0.0.1:${port}/api/boss-extension/ws`);
    } catch {
      finish(null);
      return;
    }
    socket.onopen = () => finish(socket);
    socket.onerror = () => finish(null);
    socket.onclose = () => finish(null);
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, RECONNECT_DELAY_MS);
}

async function ensureAlarm() {
  try {
    await chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  } catch {
    // 某些环境不允许创建周期过短的闹钟，WebSocket 断开时仍会自行重连。
  }
}

async function connect() {
  if (connecting) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  connecting = true;
  try {
    let socket = null;
    let port = null;
    for (const candidate of candidatePorts()) {
      socket = await trySocket(candidate);
      if (socket) {
        port = candidate;
        break;
      }
    }
    if (!socket) {
      connecting = false;
      scheduleReconnect();
      return;
    }
    ws = socket;
    preferredPort = port;
    socket.onmessage = (event) => {
      try {
        handleServerMessage(JSON.parse(String(event.data)));
      } catch {
        // 忽略无法解析的服务端消息。
      }
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      if (ws === socket) ws = null;
      connecting = false;
      if (current) current.cancelled = true;
      scheduleReconnect();
    };
    connecting = false;
    sendSocket({
      type: 'hello',
      clientId: await getClientId(),
      version: chrome.runtime.getManifest().version,
    });
  } catch {
    connecting = false;
    scheduleReconnect();
  }
}

function handleServerMessage(message) {
  if (!message || typeof message.type !== 'string') return;
  if (message.type === 'ping') {
    sendSocket({ type: 'pong', id: message.id });
    return;
  }
  if (message.type === 'cancel') {
    if (current && current.id === message.id) current.cancelled = true;
    return;
  }
  if (message.type === 'command') {
    void handleCommand(message);
  }
}

async function handleCommand(envelope) {
  const id = envelope?.id;
  const command = envelope?.command;
  if (current) {
    sendSocket({
      type: 'result',
      id,
      ok: false,
      error: { kind: 'site', message: 'BOSS 浏览器正在执行上一条任务，请稍后重试' },
    });
    return;
  }
  if (!command || command.type !== 'boss.search') {
    sendSocket({
      type: 'result',
      id,
      ok: false,
      error: { kind: 'site', message: 'BOSS 浏览器助手收到不支持的任务' },
    });
    return;
  }
  const context = { id, cancelled: false };
  current = context;
  try {
    const result = await runBossSearch(command, context);
    if (!context.cancelled) {
      sendSocket({
        type: 'result',
        id,
        ok: true,
        result: { jobs: result.jobs, finalUrl: result.finalUrl },
      });
    }
  } catch (error) {
    if (!context.cancelled) {
      sendSocket({
        type: 'result',
        id,
        ok: false,
        error: {
          kind: error?.kind || 'site',
          message: String(error?.message || error || 'BOSS 搜索失败'),
        },
      });
    }
  } finally {
    if (current === context) current = null;
  }
}

async function getBossTab() {
  const stored = await chrome.storage.local.get('bossTabId');
  if (Number.isInteger(stored.bossTabId)) {
    try {
      const tab = await chrome.tabs.get(stored.bossTabId);
      const url = tab.url || tab.pendingUrl || '';
      if (url.startsWith('https://www.zhipin.com/') || !url) return tab;
    } catch {
      // 标签页已经被关闭，重新创建。
    }
  }
  const tabs = await chrome.tabs.query({ url: ['https://www.zhipin.com/*'] });
  if (tabs.length) {
    const tab = tabs.find((item) => item.active) || tabs[0];
    await chrome.storage.local.set({ bossTabId: tab.id });
    return tab;
  }
  const created = await chrome.tabs.create({ url: 'https://www.zhipin.com/', active: true });
  await chrome.storage.local.set({ bossTabId: created.id });
  return created;
}

async function focusWindow(windowId) {
  if (!Number.isInteger(windowId)) return;
  try {
    const win = await chrome.windows.get(windowId);
    if (win?.state === 'minimized') {
      await chrome.windows.update(windowId, { state: 'normal' });
    }
    await chrome.windows.update(windowId, { focused: true });
  } catch {
    // 窗口可能已经被关闭。
  }
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

async function runBossSearch(command, context) {
  const timeoutMs = Number(command.timeoutMs) > 0 ? Number(command.timeoutMs) : 240000;
  const tab = await getBossTab();
  let lastStatus = '';
  const status = (text) => {
    if (text === lastStatus) return;
    lastStatus = text;
    sendSocket({ type: 'status', id: context.id, message: text });
  };
  status('正在打开 BOSS直聘 搜索结果页…');
  await chrome.tabs.update(tab.id, { url: command.url, active: true });
  await focusWindow(tab.windowId);
  const startedAt = Date.now();
  let lastState = null;
  let loginCount = 0;
  while (Date.now() - startedAt < timeoutMs) {
    if (context.cancelled) throw extensionError('cancelled', '任务已取消');
    let tabNow;
    try {
      tabNow = await chrome.tabs.get(tab.id);
    } catch {
      throw extensionError('site', 'BOSS 浏览器页面已关闭，请重新开始搜索');
    }
    if (tabNow.status === 'complete') {
      const state = await sendToTab(tab.id, { type: 'JOBPILOT_BOSS_COLLECT' });
      if (state) {
        lastState = state;
        if (state.verification) {
          status('页面要求完成安全验证，请在浏览器窗口中手动完成，完成后会自动继续');
          await focusWindow(tabNow.windowId);
          loginCount = 0;
        } else if (state.login) {
          loginCount += 1;
          if (loginCount >= 2) {
            throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
          }
        } else if (state.onSearch) {
          loginCount = 0;
          if (state.ready) {
            return { jobs: state.jobs || [], finalUrl: state.url };
          }
          status('已进入搜索结果页，正在读取职位列表…');
        } else {
          loginCount = 0;
          status('页面被平台临时重定向，正在等待恢复到搜索结果页…');
        }
      }
    }
    await sleep(700);
  }
  if (lastState?.verification) {
    throw extensionError('verification', '等待 BOSS直聘 安全验证超时，请在浏览器中完成验证后重试');
  }
  if (lastState && !lastState.onSearch) {
    throw extensionError('verification', 'BOSS直聘 页面持续被重定向，未能进入搜索结果页，请稍后重试');
  }
  throw extensionError('site', '等待 BOSS直聘 搜索结果加载超时，请稍后重试');
}

async function start() {
  await ensureAlarm();
  await getClientId();
  await connect();
}

void start();

chrome.runtime.onInstalled.addListener(() => {
  void start();
});

chrome.runtime.onStartup.addListener(() => {
  void start();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === RECONNECT_ALARM) void start();
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'JOBPILOT_BOSS_PAGE_READY') void start();
  return false;
});
