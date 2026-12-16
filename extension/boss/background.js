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
  if (!command || !['boss.search', 'boss.inspect', 'boss.apply'].includes(command.type)) {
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
    let result;
    if (command.type === 'boss.inspect') result = await runBossInspect(command, context);
    else if (command.type === 'boss.apply') result = await runBossApply(command, context);
    else result = await runBossSearch(command, context);
    if (!context.cancelled) {
      sendSocket({
        type: 'result',
        id,
        ok: true,
        result:
          command.type === 'boss.search' ? { jobs: result.jobs, finalUrl: result.finalUrl } : result,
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
          message: String(error?.message || error || 'BOSS 操作失败'),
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

async function runBossInspect(command, context) {
  const timeoutMs = Number(command.timeoutMs) > 0 ? Number(command.timeoutMs) : 30000;
  const tab = await getBossTab();
  sendSocket({ type: 'status', id: context.id, message: '正在打开 BOSS直聘 职位页面…' });
  await chrome.tabs.update(tab.id, { url: command.url, active: true });
  await focusWindow(tab.windowId);
  await sleep(1200);
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (context.cancelled) throw extensionError('cancelled', '任务已取消');
    let tabNow;
    try {
      tabNow = await chrome.tabs.get(tab.id);
    } catch {
      throw extensionError('site', 'BOSS 浏览器页面已关闭');
    }
    if (tabNow.status === 'complete') {
      const inspection = await sendToTab(tab.id, { type: 'JOBPILOT_BOSS_INSPECT' });
      if (inspection) return inspection;
    }
    await sleep(500);
  }
  throw extensionError('site', '读取 BOSS直聘 页面信息超时');
}

function isBossChatUrl(value) {
  try {
    const url = new URL(value);
    return url.hostname.endsWith('zhipin.com') && /^\/web\/geek\/chat(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

function isChallengeUrl(value) {
  try {
    const url = new URL(value);
    if (!url.hostname.endsWith('zhipin.com')) return false;
    return (
      /(?:verify|captcha|security[-_]?check|passport|login)/i.test(
        `${url.pathname}${url.search}`,
      ) || /^\/web\/user(?:\/|$)/.test(url.pathname)
    );
  } catch {
    return false;
  }
}

async function runBossApply(command, context) {
  const timeoutMs = Number(command.timeoutMs) > 0 ? Number(command.timeoutMs) : 180000;
  const deadline = Date.now() + timeoutMs;
  const greeting = String(command.greeting || '').trim();
  const tab = await getBossTab();
  let lastStatus = '';
  const status = (text) => {
    if (text === lastStatus) return;
    lastStatus = text;
    sendSocket({ type: 'status', id: context.id, message: text });
  };
  let loginCount = 0;

  status('正在打开 BOSS直聘 职位详情页…');
  await chrome.tabs.update(tab.id, { url: command.url, active: true });
  await focusWindow(tab.windowId);

  let detailState = null;
  let applyButton = null;
  let detailDeadline = Date.now() + 45000;
  while (Date.now() < Math.min(deadline, detailDeadline)) {
    if (context.cancelled) throw extensionError('cancelled', '任务已取消');
    let tabNow;
    try {
      tabNow = await chrome.tabs.get(tab.id);
    } catch {
      throw extensionError('site', 'BOSS 浏览器页面已关闭，请重新开始投递');
    }
    if (tabNow.status === 'complete') {
      const state = await sendToTab(tab.id, { type: 'JOBPILOT_BOSS_APPLY_STATE' });
      if (state) {
        detailState = state;
        if (state.verification) {
          detailDeadline = deadline;
          status('页面要求完成安全验证，请在浏览器窗口中手动完成，完成后会自动继续');
          await focusWindow(tabNow.windowId);
          loginCount = 0;
          await sleep(700);
          continue;
        }
        if (state.login) {
          loginCount += 1;
          if (loginCount >= 2) {
            throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
          }
          await sleep(700);
          continue;
        }
        loginCount = 0;
        if (state.onJobDetail && state.alreadyApplied) {
          return {
            status: 'already',
            message: '页面显示已沟通过，未重复发起沟通',
            greetingSent: false,
          };
        }
        if (state.onJobDetail && state.ready && state.applyButton) {
          applyButton = state.applyButton;
          break;
        }
        if (!state.onJobDetail) status('页面被平台临时重定向，正在等待职位详情页…');
        else status('已进入职位详情页，正在等待「立即沟通」按钮…');
      }
    }
    await sleep(700);
  }
  if (!applyButton) {
    if (detailState?.verification) {
      throw extensionError('verification', '等待 BOSS直聘 安全验证超时，请在浏览器中完成验证后重试');
    }
    throw extensionError(
      'job',
      '未找到「立即沟通」按钮，可能是平台改版、职位已下线或当前页面不是职位详情页',
    );
  }

  await sleep(900);
  const tabsBefore = await chrome.tabs.query({});
  const beforeIds = new Set(tabsBefore.map((item) => item.id));
  status('已找到「立即沟通」，正在发起沟通…');
  const clickResult = await sendToTab(tab.id, { type: 'JOBPILOT_BOSS_APPLY_CLICK' });
  if (!clickResult?.clicked) {
    if (clickResult?.alreadyApplied) {
      return {
        status: 'already',
        message: '页面显示已沟通过，未重复发起沟通',
        greetingSent: false,
      };
    }
    if (clickResult?.state?.verification) {
      throw extensionError('verification', 'BOSS直聘 需要完成安全验证后才能投递，请在浏览器中处理后重试');
    }
    if (clickResult?.state?.login) {
      throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
    }
    throw extensionError(
      'job',
      clickResult?.error
        ? `点击「立即沟通」失败：${clickResult.error}`
        : '未找到「立即沟通」按钮，可能是平台改版或该职位暂不支持',
    );
  }
  let redirectUrl = '';
  try {
    if (clickResult.button?.redirectUrl) {
      redirectUrl = new URL(clickResult.button.redirectUrl, 'https://www.zhipin.com').toString();
    }
  } catch {
    redirectUrl = '';
  }

  let chatTabId = null;
  let chatTab = null;
  let fallbackAt = Date.now() + 8000;
  let sawVerification = false;
  while (Date.now() < deadline) {
    if (context.cancelled) throw extensionError('cancelled', '任务已取消');
    if (Number.isFinite(fallbackAt) && Date.now() >= fallbackAt && redirectUrl) {
      status('聊天窗口未自动弹出，正在打开 BOSS直聘 聊天页…');
      await chrome.tabs.update(tab.id, { url: redirectUrl, active: true });
      await focusWindow(tab.windowId);
      chatTabId = tab.id;
      chatTab = await chrome.tabs.get(tab.id).catch(() => null);
      break;
    }
    let currentTab;
    try {
      currentTab = await chrome.tabs.get(tab.id);
    } catch {
      throw extensionError('job', 'BOSS 浏览器页面已关闭');
    }
    const currentUrl = currentTab.url || currentTab.pendingUrl || '';
    if (isBossChatUrl(currentUrl) || isChallengeUrl(currentUrl)) {
      chatTabId = tab.id;
      chatTab = currentTab;
      break;
    }
    const tabs = await chrome.tabs.query({});
    const newTabs = tabs.filter((item) => !beforeIds.has(item.id));
    const newChat = newTabs.find((item) => isBossChatUrl(item.url || item.pendingUrl || ''));
    if (newChat) {
      chatTabId = newChat.id;
      chatTab = newChat;
      break;
    }
    const newChallenge = newTabs.find((item) => isChallengeUrl(item.url || item.pendingUrl || ''));
    if (newChallenge) {
      chatTabId = newChallenge.id;
      chatTab = newChallenge;
      break;
    }
    if (currentTab.status === 'complete') {
      const pageState = await sendToTab(tab.id, { type: 'JOBPILOT_BOSS_CHAT_STATE' });
      if (pageState?.verification) {
        sawVerification = true;
        fallbackAt = Infinity;
        status('页面要求完成安全验证，请在浏览器窗口中手动完成，完成后会自动继续');
        await focusWindow(currentTab.windowId);
        loginCount = 0;
        await sleep(700);
        continue;
      }
      if (sawVerification && !pageState?.verification) {
        sawVerification = false;
        fallbackAt = Date.now() + 4000;
      }
      if (pageState?.login) {
        loginCount += 1;
        if (loginCount >= 2) {
          throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
        }
        await sleep(700);
        continue;
      }
    }
    await sleep(300);
  }
  if (!chatTabId) {
    if (detailState?.verification || sawVerification) {
      throw extensionError('verification', '等待 BOSS直聘 安全验证超时，请在浏览器中完成验证后重试');
    }
    throw extensionError(
      'job',
      '已点击「立即沟通」，但未检测到沟通窗口，请在浏览器中手动确认',
    );
  }

  try {
    await chrome.tabs.update(chatTabId, { active: true });
  } catch {
    // 标签页可能已经关闭。
  }
  await focusWindow(chatTab?.windowId);
  status('正在等待 BOSS直聘 聊天窗口加载…');

  let chatState = null;
  let sendAttempts = 0;
  let lastSendAttemptAt = 0;
  let sendFinishedAt = 0;
  let chatLikeSince = 0;
  let notFriendSince = 0;
  let chatWaitDeadline = Date.now() + 45000;
  loginCount = 0;
  while (Date.now() < Math.min(deadline, chatWaitDeadline)) {
    if (context.cancelled) throw extensionError('cancelled', '任务已取消');
    let chatTabNow;
    try {
      chatTabNow = await chrome.tabs.get(chatTabId);
    } catch {
      throw extensionError('job', 'BOSS直聘 聊天窗口已关闭，请重新投递');
    }
    if (chatTabNow.status === 'complete') {
      const state = await sendToTab(chatTabId, { type: 'JOBPILOT_BOSS_CHAT_STATE' });
      if (state) {
        chatState = state;
        if (state.verification) {
          chatWaitDeadline = deadline;
          status('页面要求完成安全验证，请在浏览器窗口中手动完成，完成后会自动继续');
          await focusWindow(chatTabNow.windowId);
          loginCount = 0;
          chatLikeSince = 0;
          notFriendSince = 0;
          await sleep(700);
          continue;
        }
        if (state.login) {
          loginCount += 1;
          if (loginCount >= 2) {
            throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
          }
          await sleep(700);
          continue;
        }
        loginCount = 0;
        if (state.notFriend) {
          if (!notFriendSince) notFriendSince = Date.now();
          if (Date.now() - notFriendSince > 4000) {
            throw extensionError(
              'job',
              'BOSS直聘 提示“该 BOSS 不在好友列表，无法沟通”。可能未成功发起沟通，请重新投递或到浏览器中手动点击「立即沟通」',
            );
          }
          status('正在等待 BOSS直聘 建立沟通…');
          await sleep(700);
          continue;
        }
        notFriendSince = 0;
        chatLikeSince ||= state.chatLike ? Date.now() : 0;
        if (
          state.inputAvailable &&
          sendAttempts < 2 &&
          Date.now() - lastSendAttemptAt > 1000
        ) {
          sendAttempts += 1;
          lastSendAttemptAt = Date.now();
          status('正在发送招呼语…');
          const result = await sendToTab(chatTabId, {
            type: 'JOBPILOT_BOSS_SEND_GREETING',
            greeting,
          });
          if (result?.sent) {
            if (result.state?.verification) {
              throw extensionError(
                'verification',
                'BOSS直聘 发送招呼语时要求安全验证，请在浏览器中完成验证后重试',
              );
            }
            if (result.state?.login) {
              throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
            }
            if (result.state?.notFriend) {
              throw extensionError(
                'job',
                'BOSS直聘 提示“该 BOSS 不在好友列表，无法沟通”，请重新投递或手动处理',
              );
            }
            return { status: 'applied', message: '已发起沟通并发送招呼语', greetingSent: true };
          }
          if (result?.notFriend || result?.state?.notFriend) {
            throw extensionError(
              'job',
              'BOSS直聘 提示“该 BOSS 不在好友列表，无法沟通”，请重新投递或手动处理',
            );
          }
          if (result?.state?.verification) {
            throw extensionError(
              'verification',
              'BOSS直聘 发送招呼语时要求安全验证，请在浏览器中完成验证后重试',
            );
          }
          if (result?.state?.login) {
            throw extensionError('login', 'BOSS直聘 需要登录后才能继续，请先在浏览器中完成登录');
          }
          if (result?.inputNotFilled) status('未能写入招呼语，正在重试…');
          else if (result?.noInput) status('未检测到招呼语输入框，正在继续等待…');
          if (sendAttempts >= 2) sendFinishedAt = Date.now();
        }
        if (sendAttempts >= 2 && sendFinishedAt && Date.now() - sendFinishedAt > 5000) {
          return {
            status: 'applied',
            message: '已发起沟通（发送招呼语未确认）',
            greetingSent: false,
          };
        }
        if (
          state.chatLike &&
          !state.inputAvailable &&
          chatLikeSince &&
          Date.now() - chatLikeSince > 20000
        ) {
          return {
            status: 'applied',
            message: '已发起沟通（未检测到招呼语输入框）',
            greetingSent: false,
          };
        }
        if (!state.chatLike) status('正在等待 BOSS直聘 聊天窗口加载…');
      } else {
        status('正在等待 BOSS直聘 聊天窗口加载…');
      }
    }
    await sleep(700);
  }
  if (sawVerification || chatState?.verification) {
    throw extensionError('verification', '等待 BOSS直聘 安全验证超时，请在浏览器中完成验证后重试');
  }
  if (chatState?.chatLike) {
    return {
      status: 'applied',
      message: '已发起沟通（未确认招呼语是否发送）',
      greetingSent: false,
    };
  }
  throw extensionError(
    'job',
    '已点击「立即沟通」，但未检测到聊天窗口，请在浏览器中手动确认',
  );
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
