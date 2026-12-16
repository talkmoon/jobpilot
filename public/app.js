const els = {
  view: document.getElementById('view'),
  pageTitle: document.getElementById('page-title'),
  eyebrow: document.getElementById('eyebrow'),
  primaryAction: document.getElementById('primary-action'),
  primaryLabel: document.getElementById('primary-label'),
  logButton: document.getElementById('log-button'),
  statusText: document.getElementById('status-text'),
  modeName: document.getElementById('mode-name'),
  modeDesc: document.getElementById('mode-desc'),
  taskDrawer: document.getElementById('task-drawer'),
  drawerTitle: document.getElementById('drawer-title'),
  drawerMeta: document.getElementById('drawer-meta'),
  drawerLogs: document.getElementById('drawer-logs'),
  drawerFoot: document.getElementById('drawer-foot'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  confirmDialog: document.getElementById('confirm-dialog'),
  confirmTitle: document.getElementById('confirm-title'),
  confirmMessage: document.getElementById('confirm-message'),
  confirmOk: document.getElementById('confirm-ok'),
  toastRoot: document.getElementById('toast-root'),
};

const ui = {
  view: 'overview',
  loaded: false,
  offline: false,
  jobFilter: 'all',
  jobQuery: '',
  jobPlatform: 'all',
  jobSort: 'score',
  selected: new Set(),
  formDirty: false,
  uploading: false,
  saving: false,
  drawerOpen: false,
  drawerForceScroll: false,
  lastSignature: '',
  taskStatuses: new Map(),
};

let state = null;
let actionBusy = false;
let refreshing = false;
let refreshPending = false;
let searchTimer = null;

const VIEWS = {
  overview: { eyebrow: '个人求职工作台', title: '总览', render: renderOverview },
  jobs: { eyebrow: '职位池', title: '职位发现', render: renderJobs },
  applications: { eyebrow: '投递追踪', title: '投递记录', render: renderApplications },
  platforms: { eyebrow: '账号连接', title: '平台账号', render: renderPlatforms },
  resume: { eyebrow: '个人档案', title: '我的简历', render: renderResume },
  settings: { eyebrow: '求职偏好', title: '系统设置', render: renderSettings },
};

const JOB_STATUS_META = {
  new: { label: '待投递', cls: 'pill-blue' },
  applied: { label: '已投递', cls: 'pill-green' },
  attention: { label: '需处理', cls: 'pill-amber' },
  failed: { label: '投递失败', cls: 'pill-red' },
  skipped: { label: '已忽略', cls: 'pill-gray' },
};

const APP_STATUS_META = {
  applied: { label: '已投递', cls: 'pill-green' },
  already: { label: '此前已投递', cls: 'pill-blue' },
  needs_attention: { label: '需处理', cls: 'pill-amber' },
  failed: { label: '投递失败', cls: 'pill-red' },
};

const TASK_STATUS_META = {
  queued: { label: '排队中', cls: 'pill-gray' },
  running: { label: '运行中', cls: 'pill-blue' },
  succeeded: { label: '已完成', cls: 'pill-green' },
  failed: { label: '失败', cls: 'pill-red' },
  attention: { label: '需处理', cls: 'pill-amber' },
  cancelled: { label: '已取消', cls: 'pill-gray' },
  interrupted: { label: '已中断', cls: 'pill-gray' },
};

const ICON_PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  sparkles:
    '<path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 16 .7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  external:
    '<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>',
  upload:
    '<path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M20 16v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  x: '<path d="M6 6l12 12M6 18 18 6"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  play: '<path d="m7 4 13 8-13 8V4Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  alert:
    '<path d="M10.3 3.9 2.2 17.5A2 2 0 0 0 3.9 20h16.2a2 2 0 0 0 1.7-2.5L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield:
    '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  file:
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>',
  link:
    '<path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  briefcase:
    '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/><path d="M3 12h18"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function joinList(value) {
  return Array.isArray(value) ? value.join('、') : String(value || '');
}

function localSplitList(value) {
  if (Array.isArray(value)) return value.flatMap((item) => localSplitList(item));
  return String(value || '')
    .split(/[,，、;；|\n\r]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function fmtDate(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${pick('month')}/${pick('day')} ${pick('hour')}:${pick('minute')}`;
}

function fmtWhen(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diff = Date.now() - date.getTime();
  if (diff >= 0 && diff < 60 * 1000) return '刚刚';
  if (diff >= 0 && diff < 3600 * 1000) return `${Math.max(1, Math.floor(diff / 60000))} 分钟前`;
  if (diff >= 0 && diff < 24 * 3600 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff >= 0 && diff < 7 * 24 * 3600 * 1000) return `${Math.floor(diff / 86400000)} 天前`;
  return fmtDate(iso);
}

function fmtBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function truncateText(value, maxLength, suffix = '…') {
  const text = String(value ?? '');
  return text.length <= maxLength ? text : text.slice(0, Math.max(0, maxLength - suffix.length)) + suffix;
}

function platformInfo(platformId) {
  return state?.platforms?.find((platform) => platform.id === platformId) || null;
}

function platformMark(platformId, large = false) {
  const platform = platformInfo(platformId);
  const brand = esc(platform?.brand || '#0f9f7a');
  const short = esc(platform?.short || platformId || '?');
  return `<span class="platform-mark${large ? ' large' : ''}" style="--brand:${brand}" aria-hidden="true">${short}</span>`;
}

function platformTag(platformId) {
  const platform = platformInfo(platformId);
  return `<span class="platform-tag" style="--brand:${esc(platform?.brand || '#0f9f7a')}">${esc(platform?.name || platformId)}</span>`;
}

function isBusy() {
  return Boolean(state && (state.activeTask || state.queuedCount > 0));
}

function cleanupSelection() {
  if (!state) return;
  for (const id of [...ui.selected]) {
    const job = state.jobs.find((item) => item.id === id);
    if (!job || job.status !== 'new') ui.selected.delete(id);
  }
}

function preflightIssue() {
  if (!state) return null;
  const prefs = state.preferences;
  if (!prefs.keywords.length) {
    return { message: '请先在「系统设置」中填写至少一个求职关键词', target: 'settings' };
  }
  if (!prefs.platforms.length) {
    return { message: '请先在「系统设置」中启用至少一个招聘平台', target: 'settings' };
  }
  if (prefs.mode === 'auto' && !state.profile.name.trim()) {
    return { message: '自动投递前，请先在「我的简历」中填写姓名', target: 'resume' };
  }
  return null;
}

function setupIssues() {
  if (!state) return [];
  const issues = [];
  if (!state.preferences.keywords.length) {
    issues.push({ text: '设置求职关键词', target: 'settings' });
  }
  if (!state.preferences.platforms.length) {
    issues.push({ text: '启用招聘平台', target: 'settings' });
  }
  if (!state.profile.name.trim()) {
    issues.push({ text: '填写简历姓名', target: 'resume' });
  }
  if (!state.profile.resumeText && !state.profile.resumeFile) {
    issues.push({ text: '添加简历正文或上传简历', target: 'resume' });
  }
  if (state.preferences.platforms.length && state.stats.confirmedPlatforms === 0) {
    issues.push({ text: '登录至少一个平台账号', target: 'platforms' });
  }
  return issues;
}

async function api(path, { method = 'GET', body } = {}) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.body = isForm ? body : JSON.stringify(body);
    if (!isForm) options.headers['Content-Type'] = 'application/json';
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('无法连接本地服务，请确认 JobPilot 仍在运行');
  }
  const text = await response.text().catch(() => '');
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(data?.error || `请求失败（${response.status}）`);
  }
  return data;
}

function toast(message, type = 'info') {
  const element = document.createElement('div');
  element.className = `toast ${type}`;
  element.innerHTML = `${icon(type === 'success' ? 'check' : type === 'error' ? 'alert' : 'sparkles')}<span>${esc(message)}</span>`;
  els.toastRoot.appendChild(element);
  while (els.toastRoot.children.length > 4) {
    els.toastRoot.firstElementChild?.remove();
  }
  window.setTimeout(() => element.remove(), type === 'error' ? 6000 : 4200);
}

function confirmDialog({ title, message, confirmLabel = '确认', cancelLabel = '取消', tone = 'primary' }) {
  return new Promise((resolve) => {
    const dialog = els.confirmDialog;
    if (dialog.open) {
      resolve(false);
      return;
    }
    els.confirmTitle.textContent = title || '确认操作';
    els.confirmMessage.textContent = message || '';
    els.confirmOk.textContent = confirmLabel;
    els.confirmOk.className = `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`;
    const cancelButton = dialog.querySelector('button[value="cancel"]');
    if (cancelButton) cancelButton.textContent = cancelLabel;
    dialog.returnValue = 'cancel';
    const onClose = () => {
      dialog.removeEventListener('close', onClose);
      resolve(dialog.returnValue === 'confirm');
    };
    dialog.addEventListener('close', onClose);
    dialog.showModal();
  });
}

function updateChrome() {
  const view = VIEWS[ui.view] || VIEWS.overview;
  els.eyebrow.textContent = view.eyebrow;
  els.pageTitle.textContent = view.title;
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.classList.toggle('active', item.dataset.view === ui.view);
  });

  const mode = state?.preferences.mode || 'confirm';
  els.modeName.textContent = mode === 'auto' ? '自动投递' : '确认后投递';
  els.modeDesc.textContent =
    mode === 'auto' ? '搜索后自动投递匹配职位' : '投递前由你逐条确认';

  if (!state) {
    els.primaryLabel.textContent = '加载中…';
    els.primaryAction.disabled = true;
  } else {
    const issue = preflightIssue();
    els.primaryLabel.textContent = issue
      ? issue.target === 'resume'
        ? '完善简历'
        : '完善求职设置'
      : mode === 'auto'
        ? '开始自动求职'
        : '搜索匹配职位';
    els.primaryAction.disabled = isBusy() || ui.offline;
    els.primaryAction.title = issue ? issue.message : '';
  }

  els.logButton.classList.remove('running', 'attention', 'failed');
  let statusLabel = '空闲';
  if (ui.offline) {
    els.logButton.classList.add('failed');
    statusLabel = '无法连接本地服务';
  } else if (state?.activeTask) {
    els.logButton.classList.add('running');
    statusLabel = `运行中 · ${truncateText(state.activeTask.title, 14)}`;
  } else if (state?.queuedCount > 0) {
    els.logButton.classList.add('running');
    statusLabel = `排队中 · ${state.queuedCount} 个任务`;
  } else {
    const latest = state?.tasks?.[0];
    if (latest?.status === 'attention') {
      els.logButton.classList.add('attention');
      statusLabel = '上次任务需处理';
    } else if (latest?.status === 'failed') {
      els.logButton.classList.add('failed');
      statusLabel = '上次任务失败';
    }
  }
  els.statusText.textContent = statusLabel;
}

function finishToastForTask(task) {
  let detail = '';
  if (task.result) {
    const result = task.result;
    if (result.search) {
      detail = `匹配 ${result.search.found ?? 0} 个，新增 ${result.search.added ?? 0} 个`;
      if (result.apply) {
        detail += `；自动投递成功 ${result.apply.applied ?? 0} 个，需处理 ${result.apply.needsAttention ?? 0} 个`;
      }
    } else if (result.found !== undefined) {
      detail = `匹配 ${result.found} 个，新增 ${result.added} 个`;
    } else if (result.attempted !== undefined) {
      detail = `成功 ${result.applied} 个，此前已投 ${result.already} 个，需处理 ${result.needsAttention} 个`;
    }
  }
  const suffix = detail ? `：${detail}` : '';
  if (task.status === 'succeeded') {
    toast(`任务完成：${task.title}${suffix}`, 'success');
  } else if (task.status === 'attention') {
    toast(`任务需要处理：${task.error || task.title}${suffix}`, 'error');
  } else if (task.status === 'failed') {
    toast(`任务失败：${task.error || task.title}${suffix}`, 'error');
  } else if (task.status === 'cancelled') {
    toast(`任务已取消：${task.title}`, 'info');
  } else if (task.status === 'interrupted') {
    toast(`任务已中断：${task.title}`, 'info');
  }
}

function applyNextState(next) {
  const wasLoaded = ui.loaded;
  const notifications = [];
  for (const task of next.tasks || []) {
    const previous = ui.taskStatuses.get(task.id);
    const finished = ['succeeded', 'failed', 'attention', 'cancelled', 'interrupted'].includes(task.status);
    if (
      wasLoaded &&
      finished &&
      ((previous && ['queued', 'running'].includes(previous)) || !previous)
    ) {
      notifications.push(task);
    }
  }
  state = next;
  for (const task of next.tasks || []) {
    ui.taskStatuses.set(task.id, task.status);
  }
  const currentTaskIds = new Set((next.tasks || []).map((task) => task.id));
  for (const id of [...ui.taskStatuses.keys()]) {
    if (!currentTaskIds.has(id)) ui.taskStatuses.delete(id);
  }
  ui.loaded = true;
  cleanupSelection();
  updateChrome();
  maybeRenderView();
  if (ui.drawerOpen) renderDrawer();
  for (const task of notifications) finishToastForTask(task);
}

async function refreshState({ silent = true } = {}) {
  if (refreshing) {
    refreshPending = true;
    return;
  }
  refreshing = true;
  try {
    const next = await api('/api/state');
    const wasOffline = ui.offline;
    ui.offline = false;
    applyNextState(next);
    if (wasOffline && !silent) toast('已重新连接本地服务', 'success');
  } catch (error) {
    const becameOffline = !ui.offline;
    ui.offline = true;
    updateChrome();
    if (!state) renderView({ preserve: false });
    if (becameOffline && (state || !silent)) {
      toast('无法连接本地服务，请确认终端中的 JobPilot 仍在运行', 'error');
    } else if (!silent) {
      toast(error.message || '刷新失败', 'error');
    }
  } finally {
    refreshing = false;
    if (refreshPending) {
      refreshPending = false;
      void refreshState({ silent: true });
    }
  }
}

function init() {
  const initial = location.hash.replace(/^#\/?/, '');
  ui.view = VIEWS[initial] ? initial : 'overview';
  history.replaceState(null, '', `#/${ui.view}`);
  bindEvents();
  updateChrome();
  renderView({ preserve: false });
  void refreshState({ silent: true });
  window.setInterval(() => {
    if (!document.hidden) void refreshState({ silent: true });
  }, 2000);
}

init();

function offlineHtml() {
  return `<div class="card card-pad"><div class="empty-state">
    <div class="empty-icon">${icon('alert')}</div>
    <h3>无法连接本地服务</h3>
    <p>请确认运行 JobPilot 的终端窗口仍然打开，然后重试。你的数据仍保存在本机数据目录中。</p>
    <button class="btn btn-primary" type="button" data-action="retry-connect">${icon('refresh')}重试连接</button>
  </div></div>`;
}

function renderUnexpectedError(error) {
  return `<div class="card card-pad"><div class="empty-state">
    <div class="empty-icon">${icon('alert')}</div>
    <h3>页面渲染遇到问题</h3>
    <p>${esc(error?.message || '未知错误')}</p>
    <button class="btn btn-ghost" type="button" data-action="retry-connect">${icon('refresh')}重新加载</button>
  </div></div>`;
}

function viewSignature() {
  if (!state) return '';
  const task = state.activeTask ? `${state.activeTask.id}:${state.activeTask.status}` : '';
  const platformSig = state.platforms.map((platform) => [
    platform.id,
    platform.loggedIn,
    platform.browserOpen,
    platform.lastError,
    platform.lastLoginAt,
    platform.enabled,
  ]);
  switch (ui.view) {
    case 'overview':
      return JSON.stringify([
        state.stats,
        platformSig,
        state.applications.slice(-6).map((item) => [item.id, item.status, item.createdAt]),
        state.preferences.mode,
        state.profile.name,
        task,
        state.tasks[0]?.id,
        state.tasks[0]?.status,
      ]);
    case 'jobs':
      return JSON.stringify([
        state.jobs.map((job) => [job.id, job.status, job.matchScore, job.lastSeenAt, job.matchReasons]),
        task,
        state.preferences.mode,
        state.preferences.platforms,
        state.preferences.minScore,
      ]);
    case 'applications':
      return JSON.stringify([
        state.applications.map((item) => [item.id, item.status, item.manual, item.createdAt]),
        state.jobs.map((job) => [job.id, job.status]),
        task,
        state.stats,
      ]);
    case 'platforms':
      return JSON.stringify([platformSig, task]);
    case 'resume':
      return JSON.stringify([state.profile, state.defaults?.greetingTemplate]);
    case 'settings':
      return JSON.stringify([
        state.preferences,
        state.profile.name,
        state.profile.title,
        state.profile.years,
        state.profile.skills,
        state.defaults?.greetingTemplate,
        state.defaults?.greetingVariables,
      ]);
    default:
      return task;
  }
}

function syncFormControls() {
  document.querySelectorAll('[data-dirty-indicator]').forEach((element) => {
    element.classList.toggle('hidden', !ui.formDirty);
  });
  document.querySelectorAll('[data-save-button]').forEach((button) => {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.textContent;
    button.disabled = ui.saving || ui.uploading;
    button.textContent = ui.saving ? '保存中…' : button.dataset.idleLabel;
  });
  const chooseButton = document.querySelector('[data-action="choose-resume"]');
  if (chooseButton) chooseButton.disabled = ui.uploading || ui.saving;
}

function maybeRenderView() {
  if (!state) return;
  if (['resume', 'settings'].includes(ui.view) && (ui.formDirty || ui.uploading || ui.saving)) return;
  const signature = viewSignature();
  if (signature !== ui.lastSignature) renderView({ preserve: true });
}

function renderView({ preserve = false } = {}) {
  if (!state) {
    els.view.innerHTML = ui.offline
      ? offlineHtml()
      : '<div class="loading-state">正在载入本机数据…</div>';
    ui.lastSignature = '';
    return;
  }
  const activeElement = preserve ? document.activeElement : null;
  const focusId =
    activeElement && activeElement.id && els.view.contains(activeElement) ? activeElement.id : '';
  const selectionStart =
    focusId && typeof activeElement.selectionStart === 'number' ? activeElement.selectionStart : null;
  const selectionEnd =
    focusId && typeof activeElement.selectionEnd === 'number' ? activeElement.selectionEnd : null;
  const scrollTop = preserve ? window.scrollY : 0;

  let html;
  try {
    html = VIEWS[ui.view]?.render() || renderOverview();
  } catch (error) {
    console.error(error);
    html = renderUnexpectedError(error);
  }
  els.view.innerHTML = html;
  ui.lastSignature = viewSignature();
  if (focusId) {
    const element = document.getElementById(focusId);
    if (element) {
      element.focus({ preventScroll: true });
      if (selectionStart !== null && typeof element.setSelectionRange === 'function') {
        try {
          element.setSelectionRange(selectionStart, selectionEnd ?? selectionStart);
        } catch {
          // 某些输入类型不支持设置光标位置。
        }
      }
    }
  }
  window.scrollTo(0, preserve ? scrollTop : 0);
  syncFormControls();
}

function markFormDirtyFrom(target) {
  if (!(target instanceof Element)) return;
  if (!target.closest('#resume-form, #settings-form')) return;
  if (!ui.formDirty) ui.formDirty = true;
  syncFormControls();
}

function scheduleJobSearchRender() {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    if (ui.view === 'jobs' && state) renderView({ preserve: true });
  }, 120);
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const viewButton = target.closest('[data-view]');
    if (viewButton) {
      if (viewButton.disabled) return;
      event.preventDefault();
      void switchView(viewButton.dataset.view);
      return;
    }
    const actionElement = target.closest('[data-action]');
    if (!actionElement || actionElement.disabled) return;
    void handleAction(actionElement.dataset.action, actionElement, event);
  });

  els.view.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === 'job-search') {
      ui.jobQuery = target.value;
      scheduleJobSearchRender();
      return;
    }
    if (target.id === 'settings-min-score') {
      const output = document.getElementById('settings-min-score-value');
      if (output) output.textContent = target.value;
    }
    if (target.id === 'settings-greeting') updateGreetingPreview();
    markFormDirtyFrom(target);
  });

  els.view.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.matches('[data-job-select]')) {
      if (target.checked) ui.selected.add(target.dataset.id);
      else ui.selected.delete(target.dataset.id);
      renderView({ preserve: true });
      return;
    }
    if (target.id === 'job-platform-filter') {
      ui.jobPlatform = target.value || 'all';
      renderView({ preserve: true });
      return;
    }
    if (target.id === 'job-sort') {
      ui.jobSort = target.value === 'newest' ? 'newest' : 'score';
      renderView({ preserve: true });
      return;
    }
    if (target.id === 'resume-file') {
      const file = target.files?.[0];
      target.value = '';
      if (file) void handleResumeUpload(file);
      return;
    }
    if (target.closest('#resume-form, #settings-form')) {
      ui.formDirty = true;
      syncFormControls();
      if (target instanceof HTMLInputElement && target.name === 'greetingTemplate') {
        updateGreetingPreview();
      }
    }
  });

  els.view.addEventListener('submit', (event) => {
    if (!(event.target instanceof HTMLFormElement)) return;
    if (event.target.id === 'resume-form') {
      event.preventDefault();
      void runAction(saveProfileForm);
    } else if (event.target.id === 'settings-form') {
      event.preventDefault();
      void runAction(saveSettingsForm);
    }
  });

  els.drawerBackdrop.addEventListener('click', closeDrawer);
  window.addEventListener('beforeunload', (event) => {
    if (!ui.formDirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshState({ silent: true });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && ui.drawerOpen && !ui.saving && !ui.uploading) {
      closeDrawer();
    }
  });
}

async function switchView(view) {
  if (!VIEWS[view] || view === ui.view) return;
  if (ui.saving || ui.uploading) {
    toast('请等待当前操作完成后再切换页面', 'info');
    return;
  }
  if (ui.formDirty) {
    const leave = await confirmDialog({
      title: '放弃未保存的更改？',
      message: '当前表单有尚未保存的修改，离开后这些修改会丢失。',
      confirmLabel: '离开',
      tone: 'danger',
    });
    if (!leave) return;
  }
  ui.formDirty = false;
  ui.view = view;
  history.replaceState(null, '', `#/${view}`);
  updateChrome();
  renderView({ preserve: false });
}

async function runAction(fn) {
  if (actionBusy) return;
  actionBusy = true;
  try {
    await fn();
  } catch (error) {
    toast(error?.message || '操作失败', 'error');
  } finally {
    actionBusy = false;
  }
}

function selectAllNew() {
  if (!state) return;
  const candidates = state.jobs
    .filter((job) => {
      if (job.status !== 'new') return false;
      if (ui.jobPlatform !== 'all' && job.platform !== ui.jobPlatform) return false;
      if (ui.jobQuery) {
        const haystack = [
          job.title,
          job.company,
          job.sourceKeyword,
          ...(job.tags || []),
          ...(job.matchReasons || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(ui.jobQuery.toLowerCase())) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (ui.jobSort === 'newest') {
        return String(b.lastSeenAt || b.discoveredAt).localeCompare(String(a.lastSeenAt || a.discoveredAt));
      }
      return b.matchScore - a.matchScore;
    });
  if (!candidates.length) {
    toast('当前筛选下没有待投递的职位', 'info');
    return;
  }
  let added = 0;
  for (const job of candidates) {
    if (ui.selected.size >= 50) break;
    if (ui.selected.has(job.id)) continue;
    if (ui.jobFilter !== 'all' && ui.jobFilter !== 'new' && ui.jobFilter !== 'attention') {
      ui.jobFilter = 'new';
    }
    ui.selected.add(job.id);
    added += 1;
  }
  if (candidates.length > 50) {
    toast('一次最多选择 50 个职位，已选择前 50 个', 'info');
  } else if (added === 0) {
    toast('这些职位已经选中', 'info');
  }
  renderView({ preserve: true });
}

async function handleAction(action, element) {
  switch (action) {
    case 'job-filter':
      ui.jobFilter = element.dataset.status || 'all';
      renderView({ preserve: true });
      return;
    case 'select-all-new':
      selectAllNew();
      return;
    case 'clear-selection':
      ui.selected.clear();
      renderView({ preserve: true });
      return;
    case 'reset-job-filters':
      ui.jobFilter = 'all';
      ui.jobQuery = '';
      ui.jobPlatform = 'all';
      renderView({ preserve: false });
      return;
    case 'open-drawer':
      openDrawer();
      return;
    case 'close-drawer':
      closeDrawer();
      return;
    case 'choose-resume':
      document.getElementById('resume-file')?.click();
      return;
    case 'insert-variable':
      insertGreetingVariable(element.dataset.variable || '');
      return;
    case 'reset-greeting':
      resetGreeting();
      return;
    default:
      break;
  }

  await runAction(async () => {
    switch (action) {
      case 'autopilot':
        await startAutopilot();
        break;
      case 'search-jobs':
        await startSearch();
        break;
      case 'apply-job':
        await startSingleApply(element.dataset.id);
        break;
      case 'batch-apply':
        await startBatchApply();
        break;
      case 'open-job':
        await openJob(element.dataset.id);
        break;
      case 'skip-job':
        await skipJob(element.dataset.id);
        break;
      case 'restore-job':
        await restoreJob(element.dataset.id);
        break;
      case 'mark-applied':
        await markApplicationApplied(element.dataset.id);
        break;
      case 'cancel-task':
        await cancelTask(element.dataset.id);
        break;
      case 'platform-login':
        await platformLogin(element.dataset.platform);
        break;
      case 'platform-open-boss-browser':
        await openBossBrowser();
        break;
      case 'platform-login-confirm':
        await confirmPlatformLogin(element.dataset.platform);
        break;
      case 'platform-close':
        await closePlatform(element.dataset.platform);
        break;
      case 'retry-connect':
        await refreshState({ silent: false });
        break;
      default:
        console.warn('未知操作', action);
    }
  });
}

async function startAutopilot() {
  if (!state) return;
  if (await blockPendingLogin()) return;
  if (isBusy()) {
    toast('已有任务正在运行，请等待完成或先停止当前任务', 'info');
    openDrawer();
    return;
  }
  const issue = preflightIssue();
  if (issue) {
    toast(issue.message, 'info');
    await switchView(issue.target);
    return;
  }
  const mode = state.preferences.mode;
  if (mode === 'auto') {
    const ok = await confirmDialog({
      title: '开始自动投递？',
      message: `JobPilot 会先搜索匹配职位，再直接投递其中的新职位。\n今日自动投递上限为 ${state.preferences.dailyLimit} 个，投递之间会随机等待 ${state.preferences.minDelaySec}-${state.preferences.maxDelaySec} 秒。\n\n自动投递可能触发平台安全验证，请确认已登录账号并了解平台规则。`,
      confirmLabel: '开始自动投递',
    });
    if (!ok) return;
  }
  await api('/api/autopilot', { method: 'POST', body: {} });
  toast(mode === 'auto' ? '已开始自动求职，正在搜索匹配职位' : '已开始搜索匹配职位', 'success');
  await refreshState({ silent: true });
  openDrawer();
}

async function startSearch() {
  if (!state) return;
  if (await blockPendingLogin()) return;
  if (isBusy()) {
    toast('已有任务正在运行，请等待完成或先停止当前任务', 'info');
    openDrawer();
    return;
  }
  if (!state.preferences.keywords.length) {
    toast('请先在「系统设置」中填写至少一个求职关键词', 'info');
    await switchView('settings');
    return;
  }
  if (!state.preferences.platforms.length) {
    toast('请先在「系统设置」中启用至少一个招聘平台', 'info');
    await switchView('settings');
    return;
  }
  await api('/api/search', { method: 'POST', body: {} });
  toast('已开始搜索职位', 'success');
  await refreshState({ silent: true });
  openDrawer();
}

function applyBlockIssue() {
  if (!state) return null;
  if (!state.profile.name.trim()) {
    return { message: '投递前请先在「我的简历」中填写姓名', target: 'resume' };
  }
  return null;
}

function pendingLoginPlatform() {
  if (!state) return null;
  return state.platforms.find((platform) => platform.loginPending) || null;
}

async function blockPendingLogin() {
  const platform = pendingLoginPlatform();
  if (!platform) return false;
  toast(`请先在「平台账号」完成 ${platform.name} 的登录确认，或关闭登录窗口后再开始任务`, 'info');
  await switchView('platforms');
  return true;
}

async function startSingleApply(jobId) {
  if (!state || !jobId) return;
  if (await blockPendingLogin()) return;
  const job = state.jobs.find((item) => item.id === jobId);
  if (!job) {
    toast('该职位不存在，请刷新页面', 'info');
    return;
  }
  if (job.status === 'applied') {
    toast('该职位已经投递过', 'info');
    return;
  }
  if (job.status === 'skipped') {
    toast('该职位已被忽略，请先恢复后再投递', 'info');
    return;
  }
  if (isBusy()) {
    toast('已有任务正在运行，请等待完成或先停止当前任务', 'info');
    openDrawer();
    return;
  }
  const block = applyBlockIssue();
  if (block) {
    toast(block.message, 'info');
    await switchView(block.target);
    return;
  }
  const isRetry = job.status !== 'new';
  await api(`/api/jobs/${encodeURIComponent(jobId)}/apply`, { method: 'POST' });
  toast(`${isRetry ? '已开始重试投递' : '已开始投递'}：${job.title}`, 'success');
  await refreshState({ silent: true });
  openDrawer();
}

async function startBatchApply() {
  if (!state) return;
  if (await blockPendingLogin()) return;
  const ids = [...ui.selected];
  if (!ids.length) {
    toast('请先勾选要投递的职位', 'info');
    return;
  }
  if (isBusy()) {
    toast('已有任务正在运行，请等待完成或先停止当前任务', 'info');
    openDrawer();
    return;
  }
  const block = applyBlockIssue();
  if (block) {
    toast(block.message, 'info');
    await switchView(block.target);
    return;
  }
  const ok = await confirmDialog({
    title: `确认批量投递 ${ids.length} 个职位？`,
    message:
      'JobPilot 会依次打开这些职位并尝试投递，每个职位之间会随机等待几秒。\n请确认这些职位与你的求职意向匹配；平台可能要求你手动完成安全验证。',
    confirmLabel: '开始投递',
  });
  if (!ok) return;
  await api('/api/jobs/apply', { method: 'POST', body: { ids } });
  ui.selected.clear();
  toast(`已开始批量投递 ${ids.length} 个职位`, 'success');
  await refreshState({ silent: true });
  openDrawer();
}

async function openJob(jobId) {
  if (!state || !jobId) return;
  if (isBusy()) {
    toast('任务运行中，请等待完成或停止任务后再打开原职位', 'info');
    return;
  }
  await api(`/api/jobs/${encodeURIComponent(jobId)}/open`, { method: 'POST' });
  toast('已在浏览器中打开职位页面', 'success');
  await refreshState({ silent: true });
}

async function skipJob(jobId) {
  if (!jobId) return;
  await api(`/api/jobs/${encodeURIComponent(jobId)}/skip`, { method: 'POST' });
  ui.selected.delete(jobId);
  toast('已忽略该职位', 'info');
  await refreshState({ silent: true });
}

async function restoreJob(jobId) {
  if (!jobId) return;
  await api(`/api/jobs/${encodeURIComponent(jobId)}/restore`, { method: 'POST' });
  toast('已恢复到待投递', 'success');
  await refreshState({ silent: true });
}

async function markApplicationApplied(applicationId) {
  if (!applicationId) return;
  await api(`/api/applications/${encodeURIComponent(applicationId)}/mark-applied`, { method: 'POST' });
  toast('已标记为投递成功', 'success');
  await refreshState({ silent: true });
}

async function cancelTask(taskId) {
  if (!taskId) return;
  await api(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
  toast('已请求取消任务，将在当前步骤结束后停止', 'info');
  await refreshState({ silent: true });
}

async function platformLogin(platformId) {
  if (!state || !platformId) return;
  if (isBusy()) {
    toast('任务运行中，请等待完成或停止任务后再打开登录窗口', 'info');
    return;
  }
  const result = await api(`/api/platforms/${encodeURIComponent(platformId)}/login`, { method: 'POST' });
  if (result.reused) {
    toast('已切换到已打开的浏览器窗口', 'info');
  } else {
    toast('已打开普通 Chrome 登录窗口：请在窗口中完成登录，然后回到本页点击「我已完成登录」', 'info');
  }
  await refreshState({ silent: true });
}

async function openBossBrowser() {
  if (isBusy()) {
    toast('任务运行中，请等待完成后再打开 BOSS 浏览器', 'info');
    return;
  }
  const result = await api('/api/platforms/boss/browser', { method: 'POST' });
  toast(
    result.reused
      ? '已切换到 BOSS 专用 Chrome 窗口'
      : '已打开 BOSS 专用 Chrome 窗口；如果扩展尚未加载，请按 BOSS 卡片提示安装',
    'info',
  );
  await refreshState({ silent: true });
}

async function confirmPlatformLogin(platformId) {
  if (!platformId) return;
  await api(`/api/platforms/${encodeURIComponent(platformId)}/login/confirm`, { method: 'POST' });
  toast('已确认登录，浏览器会保持打开并用于后续任务', 'success');
  await refreshState({ silent: true });
}

async function closePlatform(platformId) {
  if (!platformId) return;
  await api(`/api/platforms/${encodeURIComponent(platformId)}/close`, { method: 'POST' });
  toast('浏览器已关闭', 'info');
  await refreshState({ silent: true });
}

function currentDrawerTask() {
  if (!state) return null;
  return state.activeTask || state.tasks?.[0] || null;
}

function openDrawer() {
  ui.drawerOpen = true;
  ui.drawerForceScroll = true;
  els.taskDrawer.classList.add('open');
  els.taskDrawer.removeAttribute('inert');
  els.taskDrawer.setAttribute('aria-hidden', 'false');
  els.drawerBackdrop.classList.remove('hidden');
  renderDrawer();
}

function closeDrawer() {
  ui.drawerOpen = false;
  els.taskDrawer.classList.remove('open');
  els.taskDrawer.setAttribute('inert', '');
  els.taskDrawer.setAttribute('aria-hidden', 'true');
  els.drawerBackdrop.classList.add('hidden');
}

function renderDrawer() {
  if (!state) return;
  const task = currentDrawerTask();
  const logsElement = els.drawerLogs;
  const nearBottom =
    logsElement.scrollHeight - logsElement.scrollTop - logsElement.clientHeight < 80;
  els.drawerTitle.textContent = task?.title || '运行日志';
  if (!task) {
    els.drawerMeta.innerHTML = '';
    els.drawerLogs.innerHTML =
      '<div class="drawer-empty">还没有运行记录。开始搜索或投递时，这里会显示详细日志。</div>';
    els.drawerFoot.innerHTML = '';
    return;
  }
  const statusMeta = TASK_STATUS_META[task.status] || { label: task.status, cls: 'pill-gray' };
  let meta = `<span class="pill ${statusMeta.cls}">${esc(statusMeta.label)}</span><span>${esc(fmtDate(task.createdAt))}</span>`;
  if (['running', 'queued'].includes(task.status)) {
    meta += '<span>关闭面板后任务仍会继续运行</span>';
  }
  if (task.error && ['failed', 'attention'].includes(task.status)) {
    meta += `<span>${esc(truncateText(task.error, 100))}</span>`;
  }
  els.drawerMeta.innerHTML = meta;
  els.drawerLogs.innerHTML =
    task.logs?.length > 0
      ? task.logs
          .map(
            (log) =>
              `<div class="log-row"><span class="log-time">${esc(log.time)}</span><span class="log-text">${esc(log.text)}</span></div>`,
          )
          .join('')
      : '<div class="drawer-empty">任务已创建，等待日志…</div>';
  els.drawerFoot.innerHTML = ['running', 'queued'].includes(task.status)
    ? `<button class="btn btn-danger btn-sm" type="button" data-action="cancel-task" data-id="${esc(task.id)}">${icon('stop')}停止任务</button>`
    : '';
  if (ui.drawerForceScroll || nearBottom) {
    logsElement.scrollTop = logsElement.scrollHeight;
  }
  ui.drawerForceScroll = false;
}

function buildLocalGreetingPreview(template) {
  if (!state) return '';
  const profile = state.profile;
  const keywords = state.preferences.keywords || [];
  const name = String(profile.name || '').trim() || '求职者';
  const title = String(profile.title || '').trim() || keywords[0] || '相关岗位';
  const rawYears = String(profile.years || '').trim();
  const yearsNumber = Number(rawYears.replace(/年/g, ''));
  let experience;
  if (Number.isFinite(yearsNumber) && yearsNumber > 0) {
    experience = `${String(yearsNumber).replace(/\.0$/, '')}年${title}经验`;
  } else if (rawYears) {
    const yearsText = /年$/.test(rawYears) ? rawYears : `${rawYears}年`;
    experience = `${yearsText}${title}经验`;
  } else if (String(profile.title || '').trim() || keywords[0]) {
    experience = `${title}方向`;
  } else {
    experience = '有相关工作经验';
  }
  const skillsList = localSplitList(profile.skills || '');
  const skills = skillsList.length
    ? `${skillsList.slice(0, 4).join('、')}${skillsList.length > 4 ? '等' : ''}`
    : '与岗位相关的核心技能';
  const candidate = state.jobs
    .filter((job) => job.status === 'new')
    .sort((a, b) => b.matchScore - a.matchScore)[0];
  const jobTitle = candidate?.title || keywords[0] || '该岗位';
  const company = candidate?.company || '贵公司';
  const variables = {
    name,
    experience,
    skills,
    jobTitle,
    company,
    title: String(profile.title || '').trim() || keywords[0] || '',
    years: rawYears,
    city: String(profile.city || '').trim(),
  };
  const fallback = state.defaults?.greetingTemplate || '';
  const source = String(template || '').trim() || fallback;
  return truncateText(
    source
      .replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (_, key) =>
        Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : '',
      )
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/，\s*，/g, '，')
      .replace(/。\s*。/g, '。')
      .trim(),
    300,
  );
}

function updateGreetingPreview() {
  const textarea = document.getElementById('settings-greeting');
  const preview = document.getElementById('greeting-preview-text');
  if (!textarea || !preview) return;
  preview.textContent = buildLocalGreetingPreview(textarea.value);
}

function insertGreetingVariable(variable) {
  if (!variable) return;
  const textarea = document.getElementById('settings-greeting');
  if (!textarea) return;
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? start;
  textarea.value = textarea.value.slice(0, start) + variable + textarea.value.slice(end);
  textarea.focus();
  textarea.setSelectionRange(start + variable.length, start + variable.length);
  markFormDirtyFrom(textarea);
  updateGreetingPreview();
}

function resetGreeting() {
  const textarea = document.getElementById('settings-greeting');
  if (!textarea || !state) return;
  textarea.value = state.defaults?.greetingTemplate || '';
  textarea.focus();
  markFormDirtyFrom(textarea);
  updateGreetingPreview();
}

function resumeFileInfoHtml(file, uploading = false) {
  if (uploading) return '<span>正在上传并提取文字，请稍候…</span>';
  if (!file) {
    return '<span>尚未上传简历文件。上传后会自动提取文字，也可以直接在下方粘贴。</span>';
  }
  return `<strong>${esc(file.name)}</strong><span>${fmtBytes(file.size)} · ${fmtWhen(file.uploadedAt)} 上传</span>`;
}

function resumeChooseLabel() {
  return state?.profile?.resumeFile ? '更换简历文件' : '选择简历文件';
}

async function handleResumeUpload(file) {
  const wasDirty = ui.formDirty;
  ui.uploading = true;
  syncFormControls();
  const infoElement = document.getElementById('resume-file-info');
  if (infoElement) infoElement.innerHTML = resumeFileInfoHtml(null, true);
  try {
    const payload = new FormData();
    payload.append('file', file);
    const result = await api('/api/resume/upload', { method: 'POST', body: payload });
    if (state) state.profile = result.profile;
    const textarea = document.getElementById('profile-resumeText');
    if (textarea && result.resumeText) textarea.value = result.resumeText;
    const fileInfo = document.getElementById('resume-file-info');
    if (fileInfo) fileInfo.innerHTML = resumeFileInfoHtml(result.resumeFile);
    const chooseButton = document.querySelector('[data-action="choose-resume"]');
    if (chooseButton) {
      chooseButton.innerHTML = `${icon('upload')}${resumeChooseLabel()}`;
    }
    ui.formDirty = wasDirty;
    toast(
      result.warning || `简历已上传，提取 ${result.chars} 字`,
      result.warning ? 'info' : 'success',
    );
    if (!wasDirty) ui.lastSignature = viewSignature();
  } catch (error) {
    toast(error?.message || '简历上传失败', 'error');
    const fileInfo = document.getElementById('resume-file-info');
    if (fileInfo) fileInfo.innerHTML = resumeFileInfoHtml(state?.profile?.resumeFile || null);
    ui.formDirty = wasDirty;
  } finally {
    ui.uploading = false;
    syncFormControls();
  }
}

async function saveProfileForm() {
  if (!state || ui.saving || ui.uploading) return;
  const form = document.getElementById('resume-form');
  if (!form) return;
  const formData = new FormData(form);
  const payload = {};
  for (const key of [
    'name',
    'title',
    'years',
    'degree',
    'city',
    'phone',
    'email',
    'skills',
    'summary',
    'resumeText',
  ]) {
    payload[key] = String(formData.get(key) ?? '');
  }
  ui.saving = true;
  syncFormControls();
  try {
    const result = await api('/api/profile', { method: 'PUT', body: payload });
    if (state) state.profile = result.profile;
    ui.formDirty = false;
    toast('简历已保存', 'success');
    await refreshState({ silent: true });
  } catch (error) {
    toast(error?.message || '保存简历失败', 'error');
  } finally {
    ui.saving = false;
    syncFormControls();
    if (ui.view === 'resume' && state) {
      ui.lastSignature = '';
      renderView({ preserve: true });
      updateChrome();
    }
  }
}

async function saveSettingsForm() {
  if (!state || ui.saving || ui.uploading) return;
  const form = document.getElementById('settings-form');
  if (!form) return;
  const formData = new FormData(form);
  const platforms = formData.getAll('platforms').map(String);
  if (!platforms.length) {
    toast('请至少启用一个招聘平台', 'info');
    return;
  }
  const payload = {
    keywords: String(formData.get('keywords') ?? ''),
    cities: String(formData.get('cities') ?? ''),
    salaryMin: formData.get('salaryMin') ?? 0,
    excludeKeywords: String(formData.get('excludeKeywords') ?? ''),
    platforms,
    mode: String(formData.get('mode') || 'confirm'),
    dailyLimit: formData.get('dailyLimit'),
    pagesPerPlatform: formData.get('pagesPerPlatform'),
    minScore: formData.get('minScore'),
    greetingTemplate: String(formData.get('greetingTemplate') ?? ''),
    showBrowser: form.querySelector('input[name="showBrowser"]')?.checked ?? true,
    minDelaySec: formData.get('minDelaySec'),
    maxDelaySec: formData.get('maxDelaySec'),
    autoUploadResume: form.querySelector('input[name="autoUploadResume"]')?.checked ?? true,
  };
  ui.saving = true;
  syncFormControls();
  try {
    const result = await api('/api/preferences', { method: 'PUT', body: payload });
    if (state) state.preferences = result.preferences;
    ui.formDirty = false;
    toast('设置已保存', 'success');
    if (payload.mode === 'auto' && !state?.profile?.name.trim()) {
      toast('自动投递前还需要在「我的简历」中填写姓名', 'info');
    }
    await refreshState({ silent: true });
  } catch (error) {
    toast(error?.message || '保存设置失败', 'error');
  } finally {
    ui.saving = false;
    syncFormControls();
    if (ui.view === 'settings' && state) {
      ui.lastSignature = '';
      renderView({ preserve: true });
      updateChrome();
    }
  }
}

function renderOverview() {
  const s = state;
  const busy = isBusy();
  const issue = preflightIssue();
  const mode = s.preferences.mode;
  const profile = s.profile;
  const issues = setupIssues();
  const today = s.stats.todayApplied;
  const limit = s.preferences.dailyLimit;
  const pct = Math.min(100, Math.round((today / Math.max(1, limit)) * 100));
  const confirmed = s.stats.confirmedPlatforms;
  const enabled = s.stats.enabledPlatforms;
  const heroPrimaryLabel = issue
    ? issue.target === 'resume'
      ? '完善简历'
      : '完善求职设置'
    : mode === 'auto'
      ? '开始自动求职'
      : '搜索匹配职位';
  const title = profile.name.trim()
    ? `${esc(profile.name)}，让好机会主动靠近`
    : '让下一份好工作，主动找到你';
  const copy =
    mode === 'auto'
      ? 'JobPilot 会按你的关键词和期望搜索职位，再自动投递其中的匹配岗位；BOSS直聘 搜索和投递时遇到安全验证会暂停，等你在浏览器中完成后继续。'
      : 'JobPilot 会按你的关键词和期望搜索并筛选职位，所有投递都由你确认后才发出。';
  const enabledPlatforms = s.platforms.filter((platform) => platform.enabled);
  const platformChips = enabledPlatforms.length
    ? enabledPlatforms
        .map(
          (platform) =>
            `<span class="hero-platform-chip ${platform.loggedIn === 'confirmed' ? 'on' : ''}"><i></i>${esc(platform.name)}</span>`,
        )
        .join('')
    : '<span class="hero-platform-chip">尚未启用平台</span>';

  const hero = `<section class="hero">
    <div class="hero-main">
      <span class="hero-pill">${mode === 'auto' ? '自动投递模式' : '确认后投递模式'}</span>
      <h2>${title}</h2>
      <p class="hero-copy">${copy}</p>
      <div class="hero-actions">
        <button class="btn btn-primary" type="button" data-action="autopilot" ${busy ? 'disabled' : ''}>${icon('sparkles')}${heroPrimaryLabel}</button>
        ${
          profile.name.trim()
            ? `<button class="btn btn-ghost" type="button" data-view="jobs">查看职位${icon('arrowRight')}</button>`
            : `<button class="btn btn-ghost" type="button" data-view="resume">完善简历${icon('arrowRight')}</button>`
        }
      </div>
    </div>
    <div class="hero-side">
      <div>
        <div class="hero-stat-label">${mode === 'auto' ? '今日自动投递' : '今日已投递'}</div>
        <div class="hero-stat-value"><strong>${today}</strong><span>${mode === 'auto' ? `/ ${limit}` : '个'}</span></div>
        <div class="progress"><span style="width:${pct}%"></span></div>
        <p class="hero-stat-note">${
          mode === 'auto'
            ? `每日上限 ${limit} 个 · 已确认登录 ${confirmed}/${enabled} 个平台`
            : `已确认登录 ${confirmed}/${enabled} 个平台 · 参考每日上限 ${limit} 个`
        }</p>
      </div>
      <div class="hero-platforms">${platformChips}</div>
    </div>
  </section>`;

  const lastLog = s.activeTask?.logs?.slice(-1)[0]?.text || '任务正在准备中…';
  const runningBanner = s.activeTask
    ? `<div class="info-banner">
        <div class="info-icon">${icon('sparkles')}</div>
        <div style="flex:1;min-width:0">
          <strong>正在运行：${esc(s.activeTask.title)}</strong>
          <p>${esc(truncateText(lastLog, 180))}</p>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" data-action="open-drawer">查看日志</button>
      </div>`
    : '';

  const notice = issues.length
    ? `<div class="notice-card">
        <div class="notice-icon">${icon('alert')}</div>
        <div class="notice-main">
          <strong>开始前还差几步</strong>
          <p>还需要：${issues.map((item) => esc(item.text)).join('、')}</p>
        </div>
        <button class="btn btn-ghost btn-sm" type="button" data-view="${esc(issues[0].target)}">去完善${icon('arrowRight')}</button>
      </div>`
    : '';

  const attention = s.stats.attentionJobs + s.stats.failedJobs;
  const statCards = [
    {
      view: 'applications',
      label: '今日已投',
      iconName: 'send',
      iconClass: '',
      value: today,
      foot: mode === 'auto' ? `自动投递上限 ${limit} 个` : '包含手动确认与自动投递',
    },
    {
      view: 'jobs',
      label: '待投递职位',
      iconName: 'briefcase',
      iconClass: 'blue',
      value: s.stats.newJobs,
      foot: attention > 0 ? `另有 ${attention} 个职位需处理` : '通过关键词和城市筛选',
    },
    {
      view: 'applications',
      label: '累计已投递',
      iconName: 'check',
      iconClass: '',
      value: s.stats.appliedJobs,
      foot: `今日成功 ${today} 次`,
    },
    {
      view: 'platforms',
      label: '已确认登录',
      iconName: 'link',
      iconClass: 'purple',
      value: `${confirmed}<small> / ${enabled}</small>`,
      foot: '登录状态需要你手动确认',
    },
  ];
  const stats = `<div class="stats-grid">${statCards
    .map(
      (card) => `<button class="stat-card" type="button" data-view="${card.view}">
        <div class="stat-top">
          <span class="stat-label">${esc(card.label)}</span>
          <span class="stat-icon ${card.iconClass}">${icon(card.iconName)}</span>
        </div>
        <div class="stat-value">${card.value}</div>
        <div class="stat-foot">${esc(card.foot)}</div>
      </button>`,
    )
    .join('')}</div>`;

  const recentApplications = [...s.applications]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 5);
  const recentHtml = recentApplications.length
    ? `<div class="recent-list">${recentApplications
        .map((application) => {
          const statusMeta =
            APP_STATUS_META[application.status] || { label: application.status, cls: 'pill-gray' };
          return `<div class="recent-row">
            ${platformMark(application.platform)}
            <div class="recent-main">
              <div class="recent-title">${esc(application.title)}</div>
              <div class="recent-meta">${esc(application.company || '公司信息未提供')}${
                application.greetingSent ? ' · 已发送招呼语' : ''
              }</div>
            </div>
            <div class="recent-side">
              <span class="pill ${statusMeta.cls}">${esc(statusMeta.label)}</span>
              <time>${esc(fmtWhen(application.createdAt))}</time>
            </div>
          </div>`;
        })
        .join('')}</div>`
    : `<div class="empty-state">
        <div class="empty-icon">${icon('send')}</div>
        <h3>还没有投递记录</h3>
        <p>先搜索匹配职位，挑一个真正想去的岗位开始投递。</p>
        <button class="btn btn-ghost btn-sm" type="button" data-view="jobs">查看职位</button>
      </div>`;

  const platformRows = s.platforms
    .map((platform) => {
      let stateText = '尚未登录';
      let stateClass = '';
      if (platform.loginPending) {
        stateText = '登录窗口已打开，等待你确认';
        stateClass = '';
      } else if (platform.browserHeadless) {
        stateText = '后台浏览器会话运行中';
      } else if (platform.browserOpen) {
        stateText = '浏览器已打开';
      } else if (platform.loggedIn === 'confirmed') {
        stateText = '已确认登录';
      } else if (platform.lastError) {
        stateText = truncateText(platform.lastError, 54);
        stateClass = 'attention';
      }
      const action = platform.loginPending
        ? `<button class="btn btn-ghost btn-sm" type="button" data-view="platforms">去确认</button>`
        : platform.loggedIn === 'confirmed'
          ? `<button class="btn btn-ghost btn-sm" type="button" data-view="platforms">管理</button>`
          : `<button class="btn btn-ghost btn-sm" type="button" data-action="platform-login" data-platform="${esc(platform.id)}" ${busy ? 'disabled' : ''}>${icon('link')}去登录</button>`;
      return `<div class="platform-row">
        ${platformMark(platform.id)}
        <div class="platform-row-main">
          <div class="platform-row-name">${esc(platform.name)}</div>
          <div class="platform-row-state ${stateClass}">${esc(stateText)}</div>
        </div>
        ${action}
      </div>`;
    })
    .join('');

  return `${hero}${runningBanner}${notice}${stats}
    <div class="overview-grid">
      <section class="card card-pad">
        <div class="section-head">
          <div>
            <h2>最近投递</h2>
            <p>最新的投递结果会显示在这里。</p>
          </div>
          <button class="text-link" type="button" data-view="applications">全部记录${icon('arrowRight')}</button>
        </div>
        ${recentHtml}
      </section>
      <section class="card card-pad">
        <div class="section-head">
          <div>
            <h2>平台连接</h2>
            <p>登录一次后，会自动复用浏览器会话。</p>
          </div>
          <button class="text-link" type="button" data-view="platforms">管理${icon('arrowRight')}</button>
        </div>
        <div class="platform-list">${platformRows}</div>
      </section>
    </div>`;
}

function jobStatusCounts() {
  const counts = { all: state.jobs.length, new: 0, attention: 0, applied: 0, skipped: 0 };
  for (const job of state.jobs) {
    if (job.status === 'attention' || job.status === 'failed') counts.attention += 1;
    else if (counts[job.status] !== undefined) counts[job.status] += 1;
  }
  return counts;
}

function jobMatchesFilters(job) {
  if (ui.jobFilter !== 'all') {
    if (ui.jobFilter === 'attention') {
      if (!['attention', 'failed'].includes(job.status)) return false;
    } else if (job.status !== ui.jobFilter) {
      return false;
    }
  }
  if (ui.jobPlatform !== 'all' && job.platform !== ui.jobPlatform) return false;
  const query = ui.jobQuery.trim().toLowerCase();
  if (query) {
    const haystack = [
      job.title,
      job.company,
      job.sourceKeyword,
      job.city,
      ...(job.tags || []),
      ...(job.matchReasons || []),
    ]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }
  return true;
}

function sortedJobs(jobs) {
  return [...jobs].sort((a, b) => {
    if (ui.jobSort === 'newest') {
      return String(b.lastSeenAt || b.discoveredAt).localeCompare(String(a.lastSeenAt || a.discoveredAt));
    }
    return (
      (Number(b.matchScore) || 0) - (Number(a.matchScore) || 0) ||
      String(b.lastSeenAt || b.discoveredAt).localeCompare(String(a.lastSeenAt || a.discoveredAt))
    );
  });
}

function renderJobCard(job, busy) {
  const statusMeta = JOB_STATUS_META[job.status] || { label: job.status, cls: 'pill-gray' };
  const score = Math.max(0, Math.min(100, Number(job.matchScore) || 0));
  const ringColor = score >= 80 ? '#0f9f7a' : score >= 60 ? '#2c9b82' : '#d99026';
  const tags = (job.tags || []).slice(0, 5);
  const moreTags = (job.tags?.length || 0) - tags.length;
  const reasons = (job.matchReasons || []).slice(0, 3);
  const selected = ui.selected.has(job.id);
  const selectable = job.status === 'new';
  const disabled = busy ? 'disabled' : '';
  const metaParts = [];
  if (job.salary) metaParts.push(`<span class="salary">${esc(job.salary)}</span>`);
  if (job.city) metaParts.push(`<span>${esc(job.city)}</span>`);
  if (job.experience) metaParts.push(`<span>${esc(job.experience)}</span>`);
  if (job.degree) metaParts.push(`<span>${esc(job.degree)}</span>`);
  if (job.sourceKeyword) metaParts.push(`<span>关键词：${esc(job.sourceKeyword)}</span>`);

  const actions = [];
  if (['new', 'attention', 'failed'].includes(job.status)) {
    actions.push(
      `<button class="btn btn-primary btn-sm" type="button" data-action="apply-job" data-id="${esc(job.id)}" ${disabled}>${icon('send')}${job.status === 'new' ? '投递' : '重试'}</button>`,
    );
  }
  if (job.status === 'skipped') {
    actions.push(
      `<button class="btn btn-ghost btn-sm" type="button" data-action="restore-job" data-id="${esc(job.id)}" ${disabled}>恢复</button>`,
    );
  }
  actions.push(
    `<button class="btn btn-ghost btn-sm" type="button" data-action="open-job" data-id="${esc(job.id)}" ${disabled}>${icon('external')}原职位</button>`,
  );
  if (!['applied', 'skipped'].includes(job.status)) {
    actions.push(
      `<button class="btn btn-ghost btn-sm" type="button" data-action="skip-job" data-id="${esc(job.id)}" ${disabled}>忽略</button>`,
    );
  }

  return `<article class="card job-card${selected ? ' selected' : ''}">
    <label class="job-check" title="${selectable ? '选择该职位' : '只有待投递职位可以批量投递'}">
      <input type="checkbox" data-job-select data-id="${esc(job.id)}" aria-label="选择 ${esc(job.title)}" ${selected ? 'checked' : ''} ${selectable ? '' : 'disabled'} />
    </label>
    <div class="job-body">
      <div class="job-top">
        <div class="job-heading">
          <h3 class="job-title">${esc(job.title)}</h3>
          ${platformTag(job.platform)}
          <span class="pill ${statusMeta.cls}">${esc(statusMeta.label)}</span>
        </div>
        <div class="match-score" style="--score:${score};--ring:${ringColor}" title="匹配度 ${score}">
          <div class="ring"><span>${score}</span></div>
          <small>匹配度</small>
        </div>
      </div>
      <p class="job-company">${esc(job.company || '公司信息未提供')}</p>
      ${metaParts.length ? `<div class="job-meta">${metaParts.join('')}</div>` : ''}
      ${tags.length ? `<div class="job-tags">${tags.map((tag) => `<span class="tag-pill">${esc(tag)}</span>`).join('')}${moreTags > 0 ? `<span class="tag-pill">+${moreTags}</span>` : ''}</div>` : ''}
      <p class="job-reasons">${reasons.length ? `匹配：${esc(reasons.join(' · '))}` : '由关键词与偏好筛选通过'}</p>
      <div class="job-footer">
        <div class="job-actions">${actions.join('')}</div>
        <span class="job-date">最近出现：${esc(fmtWhen(job.lastSeenAt || job.discoveredAt))}</span>
      </div>
    </div>
  </article>`;
}

function renderJobs() {
  const busy = isBusy();
  const counts = jobStatusCounts();
  const visible = sortedJobs(state.jobs.filter((job) => jobMatchesFilters(job)));
  const selectedCount = ui.selected.size;
  const filters = [
    ['all', '全部', counts.all],
    ['new', '待投递', counts.new],
    ['attention', '需处理', counts.attention],
    ['applied', '已投递', counts.applied],
    ['skipped', '已忽略', counts.skipped],
  ];
  const segmented = filters
    .map(
      ([status, label, count]) =>
        `<button type="button" class="${ui.jobFilter === status ? 'active' : ''}" data-action="job-filter" data-status="${status}">${label}<span class="count">${count}</span></button>`,
    )
    .join('');
  const platformOptions = state.platforms
    .map(
      (platform) =>
        `<option value="${esc(platform.id)}" ${ui.jobPlatform === platform.id ? 'selected' : ''}>${esc(platform.name)}</option>`,
    )
    .join('');
  const toolbar = `<div class="card toolbar">
    <div class="segmented" role="tablist" aria-label="职位状态">${segmented}</div>
    <div class="toolbar-right">
      <div class="search-box">
        ${icon('search')}
        <input id="job-search" type="search" placeholder="搜索职位、公司或标签" value="${esc(ui.jobQuery)}" aria-label="搜索职位" />
      </div>
      <select id="job-platform-filter" aria-label="按平台筛选">
        <option value="all" ${ui.jobPlatform === 'all' ? 'selected' : ''}>全部平台</option>
        ${platformOptions}
      </select>
      <select id="job-sort" aria-label="排序方式">
        <option value="score" ${ui.jobSort === 'score' ? 'selected' : ''}>按匹配度</option>
        <option value="newest" ${ui.jobSort === 'newest' ? 'selected' : ''}>按发现时间</option>
      </select>
      <button class="btn btn-ghost btn-sm" type="button" data-action="search-jobs" ${busy ? 'disabled' : ''} title="用当前设置搜索职位">${icon('search')}搜索</button>
    </div>
  </div>`;

  const bulkBar =
    selectedCount > 0
      ? `<div class="bulk-bar">
          <div><strong>已选择 ${selectedCount} 个职位</strong><span style="color:#a9c4b8"> · 一次最多 50 个</span></div>
          <div class="bulk-bar-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-action="clear-selection">取消选择</button>
            <button class="btn btn-primary btn-sm" type="button" data-action="batch-apply" ${busy ? 'disabled' : ''}>${icon('send')}批量投递</button>
          </div>
        </div>`
      : '';
  const listHint = `<div class="list-hint">
    <span>显示 ${visible.length} 个职位${selectedCount ? `，已选 ${selectedCount} 个` : ''}</span>
    ${counts.new > 0 ? `<button class="text-link" type="button" data-action="select-all-new">${icon('check')}全选当前待投递</button>` : ''}
  </div>`;

  let content;
  if (!state.jobs.length) {
    content = `<div class="card"><div class="empty-state">
      <div class="empty-icon">${icon('briefcase')}</div>
      <h3>职位池还是空的</h3>
      <p>先到「系统设置」填写求职关键词和期望城市，然后回到这里搜索职位。你也可以直接点击顶部按钮开始一键求职。</p>
      <button class="btn btn-primary" type="button" data-action="search-jobs">${icon('search')}用当前设置搜索</button>
    </div></div>`;
  } else if (!visible.length) {
    content = `<div class="card"><div class="empty-state">
      <div class="empty-icon">${icon('search')}</div>
      <h3>没有符合筛选条件的职位</h3>
      <p>试试清空搜索词、切换状态或平台筛选，或者重新搜索获取更多职位。</p>
      <button class="btn btn-ghost btn-sm" type="button" data-action="reset-job-filters">清空筛选条件</button>
    </div></div>`;
  } else {
    content = `<div class="job-list">${visible.map((job) => renderJobCard(job, busy)).join('')}</div>`;
  }

  return `<div class="info-banner">
      <div class="info-icon">${icon('shield')}</div>
      <div>
        <strong>只投递你真正想去的职位</strong>
        <p>搜索会按关键词、城市、薪资和排除词筛选。BOSS直聘 搜索和投递时遇到安全验证会暂停并等待你在浏览器中完成，之后自动继续。</p>
      </div>
    </div>
    ${toolbar}
    ${bulkBar}
    ${listHint}
    ${content}`;
}

function screenshotUrl(path) {
  const name = String(path || '').split('/').pop() || '';
  return `/api/screenshots/${encodeURIComponent(name)}`;
}

function renderApplications() {
  const applications = [...state.applications].sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt)),
  );
  const busy = isBusy();
  const needsAttention = applications.filter((item) =>
    ['needs_attention', 'failed'].includes(item.status),
  ).length;
  const summary = `<div class="table-summary">
    <span><strong>${applications.length}</strong> 条记录</span>
    <span>成功职位 <strong>${state.stats.appliedJobs}</strong></span>
    <span>今日已投 <strong>${state.stats.todayApplied}</strong></span>
    <span>需处理 <strong>${needsAttention}</strong></span>
  </div>`;

  if (!applications.length) {
    return `${summary}<div class="card"><div class="empty-state">
      <div class="empty-icon">${icon('send')}</div>
      <h3>还没有投递记录</h3>
      <p>去「职位发现」挑选合适的职位并确认投递；每一次投递结果都会记录在这里。</p>
      <button class="btn btn-ghost btn-sm" type="button" data-view="jobs">去职位发现</button>
    </div></div>`;
  }

  const rows = applications
    .slice(0, 300)
    .map((application) => {
      const statusMeta =
        APP_STATUS_META[application.status] || { label: application.status, cls: 'pill-gray' };
      const job = state.jobs.find((item) => item.id === application.jobId) || null;
      const actions = [];
      if (application.screenshot) {
        actions.push(
          `<a class="btn-link" href="${esc(screenshotUrl(application.screenshot))}" target="_blank" rel="noopener">查看截图</a>`,
        );
      }
      if (
        job &&
        !['applied', 'skipped'].includes(job.status) &&
        ['needs_attention', 'failed'].includes(application.status)
      ) {
        actions.push(
          `<button class="btn btn-ghost btn-sm" type="button" data-action="apply-job" data-id="${esc(job.id)}" ${busy ? 'disabled' : ''}>重试</button>`,
        );
      }
      if (['needs_attention', 'failed'].includes(application.status)) {
        actions.push(
          `<button class="btn btn-soft btn-sm" type="button" data-action="mark-applied" data-id="${esc(application.id)}" ${busy ? 'disabled' : ''}>我已手动投递</button>`,
        );
      }
      const messageParts = [];
      if (application.greetingSent) messageParts.push('已发送招呼语');
      if (application.manual) messageParts.push('手动确认');
      if (application.message) messageParts.push(application.message);
      const messageText = messageParts.join(' · ');
      return `<tr>
        <td>
          <div class="cell-title">${esc(application.title)}</div>
          <div class="cell-sub">${esc(application.company || '公司信息未提供')}</div>
        </td>
        <td>${platformTag(application.platform)}</td>
        <td><span class="pill ${statusMeta.cls}">${esc(statusMeta.label)}</span></td>
        <td><time datetime="${esc(application.createdAt)}" title="${esc(fmtDate(application.createdAt))}">${esc(fmtWhen(application.createdAt))}</time></td>
        <td><div class="cell-message" title="${esc(messageText)}">${esc(messageText || '—')}</div></td>
        <td><div class="cell-actions">${actions.join('') || '<span class="field-hint">—</span>'}</div></td>
      </tr>`;
    })
    .join('');
  const limitNote =
    applications.length > 300
      ? `<p class="table-summary" style="padding:12px 14px 0">仅显示最近 300 条记录，更多历史已保留在本机数据文件中。</p>`
      : '';
  return `${summary}<div class="card table-card">
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>职位 / 公司</th>
            <th>平台</th>
            <th>状态</th>
            <th>时间</th>
            <th>说明</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${limitNote}
  </div>`;
}

function renderPlatforms() {
  const busy = isBusy();
  const cards = state.platforms
    .map((platform) => {
      let statusMeta;
      if (platform.loginPending) statusMeta = { label: '等待完成登录', cls: 'pill-blue' };
      else if (platform.browserHeadless) statusMeta = { label: '后台会话运行中', cls: 'pill-blue' };
      else if (platform.browserOpen) {
        statusMeta =
          platform.loggedIn === 'confirmed'
            ? { label: '已确认登录 · 窗口打开', cls: 'pill-green' }
            : { label: '浏览器已打开', cls: 'pill-blue' };
      } else if (platform.loggedIn === 'confirmed') {
        statusMeta = { label: '已确认登录', cls: 'pill-green' };
      }
      else if (platform.lastError) statusMeta = { label: '需要处理', cls: 'pill-amber' };
      else statusMeta = { label: '尚未登录', cls: 'pill-gray' };
      const errorBlock = platform.lastError
        ? `<div class="inline-alert">
            ${icon('alert')}
            <div><strong>上次提示：</strong>${esc(platform.lastError)}${
              platform.lastErrorAt ? ` <span>· ${esc(fmtWhen(platform.lastErrorAt))}</span>` : ''
            }</div>
          </div>`
        : '';
      const bossExtensionMissing =
        platform.id === 'boss' && platform.enabled && !state.bossExtension?.connected;
      const bossExtensionBlock = bossExtensionMissing
        ? `<div class="inline-alert">
            ${icon('alert')}
            <div>
              <strong>BOSS 浏览器助手未连接。</strong>
              BOSS直聘 的搜索和投递需要通过浏览器助手扩展执行。如果尚未安装：<br />
              1. 点击下方按钮打开 BOSS 专用 Chrome；<br />
              2. 在地址栏输入 <strong>chrome://extensions</strong> 并回车；<br />
              3. 开启「开发者模式」，点击「加载已解压的扩展程序」，选择下面的目录（只需安装一次）。
              <br />如果已经安装，打开 BOSS 浏览器窗口后会自动连接。
              <div class="extension-path">${esc(state.bossExtension?.extensionDir || 'extension/boss')}</div>
              <div style="margin-top:8px"><button class="btn btn-ghost btn-sm" type="button" data-action="platform-open-boss-browser" data-platform="boss" ${busy ? 'disabled' : ''}>打开 BOSS 浏览器</button></div>
            </div>
          </div>`
        : '';
      let loginButton = '';
      if (!platform.loginPending) {
        if (platform.loggedIn === 'confirmed' && platform.browserOpen && !platform.browserHeadless) {
          loginButton = `<button class="btn btn-primary btn-sm" type="button" data-action="platform-login" data-platform="${esc(platform.id)}" ${busy ? 'disabled' : ''}>切换到浏览器${icon('arrowRight')}</button>`;
        } else if (platform.loggedIn === 'confirmed' && platform.browserOpen && platform.browserHeadless) {
          loginButton = '';
        } else if (platform.loggedIn === 'confirmed') {
          loginButton = `<button class="btn btn-ghost btn-sm" type="button" data-action="platform-login" data-platform="${esc(platform.id)}" ${busy ? 'disabled' : ''}>重新登录${icon('arrowRight')}</button>`;
        } else {
          loginButton = `<button class="btn btn-primary btn-sm" type="button" data-action="platform-login" data-platform="${esc(platform.id)}" ${busy ? 'disabled' : ''}>打开登录${icon('arrowRight')}</button>`;
        }
      }
      const confirmButton = platform.loginPending
        ? `<button class="btn btn-soft btn-sm" type="button" data-action="platform-login-confirm" data-platform="${esc(platform.id)}" ${busy ? 'disabled' : ''}>${icon('check')}我已完成登录</button>`
        : '';
      const closeButton = platform.browserOpen
        ? `<button class="btn btn-ghost btn-sm" type="button" data-action="platform-close" data-platform="${esc(platform.id)}" ${busy ? 'disabled' : ''}>关闭浏览器</button>`
        : '';
      const lastLoginText = platform.lastLoginAt
        ? `上次确认登录：${esc(fmtWhen(platform.lastLoginAt))}`
        : '还没有确认过登录';
      const extensionNote =
        platform.id === 'boss' && state.bossExtension?.connected ? ' BOSS 浏览器助手已连接。' : '';
      const followupNote =
        platform.id === 'boss'
          ? '登录状态由你手动确认；确认后窗口会保持打开，BOSS直聘 的搜索和投递会通过浏览器助手扩展在该窗口中执行，任务运行期间请不要手动关闭它。'
          : '登录状态由你手动确认；确认后工具会接管这个浏览器窗口并用于后续任务，任务运行期间请不要手动关闭它。';
      return `<section class="card card-pad platform-card">
        <div class="platform-head">
          ${platformMark(platform.id, true)}
          <div class="platform-head-main">
            <h2>${esc(platform.name)}</h2>
            <p>${esc(platform.description)}</p>
          </div>
          <span class="pill ${statusMeta.cls}">${esc(statusMeta.label)}</span>
        </div>
        <p class="platform-hint">${esc(platform.hint || '')}</p>
        ${!platform.enabled ? '<p class="platform-note">当前设置中未启用该平台，可在「系统设置」中勾选启用。</p>' : ''}
        ${errorBlock}
        ${bossExtensionBlock}
        <div class="platform-actions">
          ${loginButton}${confirmButton}${closeButton}
        </div>
        <p class="platform-note">${lastLoginText}。${extensionNote}${followupNote}若之后登录失效，任务会把平台标记为需要处理。</p>
      </section>`;
    })
    .join('');

  return `<div class="info-banner">
      <div class="info-icon">${icon('shield')}</div>
      <div>
        <strong>用你自己的浏览器会话登录</strong>
        <p>点击「打开登录」后，会启动一个独立的普通 Chrome 窗口。请在窗口中完成扫码或短信登录，然后回到本页点击「我已完成登录」；确认后请保持窗口打开，后续任务会复用它。BOSS直聘 需要在这个专用 Chrome 中安装一次浏览器助手扩展（见 BOSS 卡片）。JobPilot 不读取、不保存密码，也不会绕过验证码或安全验证。</p>
      </div>
    </div>
    <div class="platform-grid">${cards}</div>
    <div class="card card-pad" style="margin-top:16px">
      <div class="section-head">
        <div>
          <h2>登录流程</h2>
          <p>每个平台都有独立的浏览器资料目录，登录一次后下次会自动复用。</p>
        </div>
      </div>
      <div class="steps">
        <div class="step-item"><strong><span>1</span>打开登录窗口</strong><p>在普通 Chrome 窗口中完成登录；如果平台要求滑块或短信验证，请直接手动完成。</p></div>
        <div class="step-item"><strong><span>2</span>确认登录状态</strong><p>回到本页点击「我已完成登录」。确认后窗口会保持打开并保留登录会话；BOSS直聘 还需要在这个专用 Chrome 中加载一次浏览器助手扩展。</p></div>
        <div class="step-item"><strong><span>3</span>开始求职</strong><p>在总览或职位发现中开始搜索；自动投递模式下会按你的筛选条件投递。</p></div>
      </div>
    </div>`;
}

function profileField({ id, name, label, value, placeholder = '', type = 'text', hint = '', attrs = '' }) {
  return `<div class="field">
    <label for="${id}">${esc(label)}</label>
    <input id="${id}" name="${name}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" ${attrs} />
    ${hint ? `<span class="field-hint">${esc(hint)}</span>` : ''}
  </div>`;
}

function renderResume() {
  const profile = state.profile;
  const file = profile.resumeFile;
  const chooseDisabled = ui.uploading || ui.saving ? 'disabled' : '';
  const chooseText = ui.uploading ? '解析中…' : resumeChooseLabel();
  return `<form id="resume-form" class="form-stack" autocomplete="off">
    <div class="card card-pad">
      <div class="section-head">
        <div>
          <h2>基本信息</h2>
          <p>这些信息用于匹配职位和生成招呼语，请与你的真实简历保持一致。</p>
        </div>
      </div>
      <div class="form-grid">
        ${profileField({ id: 'profile-name', name: 'name', label: '姓名', value: profile.name, placeholder: '你的姓名' })}
        ${profileField({ id: 'profile-title', name: 'title', label: '当前 / 目标职位', value: profile.title, placeholder: '例如：前端开发工程师' })}
        ${profileField({ id: 'profile-years', name: 'years', label: '工作年限', value: profile.years, placeholder: '例如：5 或 5年以上' })}
        ${profileField({ id: 'profile-degree', name: 'degree', label: '学历', value: profile.degree, placeholder: '例如：本科' })}
        ${profileField({ id: 'profile-city', name: 'city', label: '所在城市', value: profile.city, placeholder: '例如：上海' })}
        ${profileField({ id: 'profile-phone', name: 'phone', label: '手机号', value: profile.phone, placeholder: '选填，仅保存在本机', type: 'tel' })}
        ${profileField({ id: 'profile-email', name: 'email', label: '邮箱', value: profile.email, placeholder: '选填，仅保存在本机', type: 'email' })}
      </div>
    </div>
    <div class="card card-pad">
      <div class="section-head">
        <div>
          <h2>技能与简介</h2>
          <p>技能会参与职位匹配，也会出现在招呼语中。</p>
        </div>
      </div>
      <div class="field">
        <label for="profile-skills">核心技能</label>
        <input id="profile-skills" name="skills" type="text" value="${esc(profile.skills)}" placeholder="例如：React、Vue、TypeScript、Node.js" autocomplete="off" />
        <span class="field-hint">用顿号或逗号分隔；不要堆砌与你无关的技能。</span>
      </div>
      <div class="field" style="margin-top:16px">
        <label for="profile-summary">个人简介</label>
        <textarea id="profile-summary" name="summary" rows="4" placeholder="用几句话介绍你的经验、优势和求职方向。">${esc(profile.summary)}</textarea>
      </div>
    </div>
    <div class="card card-pad">
      <div class="section-head">
        <div>
          <h2>简历文件</h2>
          <p>支持 PDF、DOCX、TXT、MD，最大 10MB。文件只保存在本机。</p>
        </div>
      </div>
      <div class="upload-zone">
        <input id="resume-file" type="file" accept=".pdf,.docx,.txt,.md" hidden />
        <button class="btn btn-ghost" type="button" data-action="choose-resume" ${chooseDisabled}>${icon('upload')}${esc(chooseText)}</button>
        <div class="upload-info" id="resume-file-info">${resumeFileInfoHtml(file, ui.uploading)}</div>
      </div>
      <div class="field" style="margin-top:18px">
        <label for="profile-resumeText">简历正文</label>
        <textarea id="profile-resumeText" name="resumeText" rows="14" placeholder="上传简历文件后会自动提取文字，你也可以直接粘贴正文。">${esc(profile.resumeText)}</textarea>
        <span class="field-hint">主要用于匹配和查看；大多数平台投递时会使用平台内保存的在线简历，建议提前在各平台完善在线简历。</span>
      </div>
    </div>
    <div class="form-footer">
      <div class="form-footer-note">
        <span class="unsaved-indicator ${ui.formDirty ? '' : 'hidden'}" data-dirty-indicator>有未保存的更改</span>
        <span>资料只保存在本机数据目录。</span>
      </div>
      <button class="btn btn-primary" type="submit" data-save-button>保存简历</button>
    </div>
  </form>`;
}

function renderSettings() {
  const prefs = state.preferences;
  const variables = state.defaults?.greetingVariables || [];
  const modeCard = (value, title, description, badge, warn = false) => `<label class="mode-option">
    <input type="radio" name="mode" value="${value}" ${prefs.mode === value ? 'checked' : ''} />
    <div>
      <strong>${title}</strong>
      <span>${description}</span>
      <em class="${warn ? 'warn' : ''}">${badge}</em>
    </div>
  </label>`;
  const platformChecks = state.platforms
    .map(
      (platform) => `<label class="check-card">
        <input type="checkbox" name="platforms" value="${esc(platform.id)}" ${platform.enabled ? 'checked' : ''} />
        <span class="check-ui">${icon('check')}</span>
        ${platformMark(platform.id)}
        <span class="check-card-body">
          <strong>${esc(platform.name)}</strong>
          <span>${esc(platform.description)}</span>
        </span>
      </label>`,
    )
    .join('');
  const variableChips = variables
    .map(
      (variable) =>
        `<button class="chip-btn" type="button" data-action="insert-variable" data-variable="${esc(variable.key)}" title="${esc(variable.label)}">${esc(variable.key)}</button>`,
    )
    .join('');

  return `<div class="info-banner">
      <div class="info-icon">${icon('shield')}</div>
      <div>
        <strong>请合理使用自动投递</strong>
        <p>请遵守各招聘平台的使用规则，控制投递频率，只投递你真正有意向的职位。自动投递可能触发安全验证或账号限制；JobPilot 不会绕过验证码，也不会向第三方上传你的简历数据。建议先用「确认后投递」模式熟悉流程。</p>
      </div>
    </div>
    <form id="settings-form" class="form-stack" autocomplete="off">
      <div class="card card-pad">
        <div class="section-head">
          <div>
            <h2>求职偏好</h2>
            <p>搜索会用这些条件组合生成搜索计划，并在本地按同样条件筛选。</p>
          </div>
        </div>
        <div class="form-grid">
          <div class="field span-2">
            <label for="settings-keywords">求职关键词</label>
            <input id="settings-keywords" name="keywords" type="text" value="${esc(joinList(prefs.keywords))}" placeholder="例如：前端开发、Web前端、React" autocomplete="off" />
            <span class="field-hint">用顿号或逗号分隔多个关键词；搜索结果需要命中关键词才会进入职位池，建议填写 1-3 个核心方向。</span>
          </div>
          <div class="field">
            <label for="settings-cities">期望城市</label>
            <input id="settings-cities" name="cities" type="text" value="${esc(joinList(prefs.cities))}" placeholder="例如：上海、杭州" autocomplete="off" />
            <span class="field-hint">留空表示不限城市；填写多个城市时，搜索会按城市分别组合，耗时也会增加。</span>
          </div>
          <div class="field">
            <label for="settings-salary-min">期望月薪下限（K）</label>
            <input id="settings-salary-min" name="salaryMin" type="number" min="0" max="500" step="1" value="${esc(prefs.salaryMin)}" />
            <span class="field-hint">单位千元/月；0 表示不限。低于此薪资的职位会被过滤。</span>
          </div>
          <div class="field span-2">
            <label for="settings-exclude-keywords">排除关键词</label>
            <input id="settings-exclude-keywords" name="excludeKeywords" type="text" value="${esc(joinList(prefs.excludeKeywords))}" placeholder="例如：外包、驻场、保险" autocomplete="off" />
            <span class="field-hint">职位标题、公司、标签或描述中出现这些词时会被过滤；请谨慎填写，避免误伤。</span>
          </div>
        </div>
      </div>

      <div class="card card-pad">
        <div class="section-head">
          <div>
            <h2>投递模式</h2>
            <p>模式会影响「一键求职」开始后是否自动发出投递。</p>
          </div>
        </div>
        <div class="mode-options">
          ${modeCard('confirm', '确认后投递', '自动搜索并匹配职位，但每个职位都由你点击「投递」后才发出。', '推荐 · 更稳妥')}
          ${modeCard('auto', '自动投递', '搜索后按匹配度自动投递新职位，并受每日上限和随机间隔约束。', '会直接投递简历 / 发起沟通', true)}
        </div>
      </div>

      <div class="card card-pad">
        <div class="section-head">
          <div>
            <h2>匹配与投递节奏</h2>
            <p>合理的上限和间隔既能保护账号，也能保证沟通质量。</p>
          </div>
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="settings-daily-limit">每日自动投递上限</label>
            <input id="settings-daily-limit" name="dailyLimit" type="number" min="1" max="100" step="1" value="${esc(prefs.dailyLimit)}" />
            <span class="field-hint">仅在「自动投递」模式下生效，建议从 5-10 个开始尝试。</span>
          </div>
          <div class="field">
            <label for="settings-pages">每个关键词 × 城市的翻页数</label>
            <input id="settings-pages" name="pagesPerPlatform" type="number" min="1" max="3" step="1" value="${esc(prefs.pagesPerPlatform)}" />
            <span class="field-hint">1-3 页。关键词和城市越多、页数越多，搜索耗时越长；每个平台单次最多 24 次搜索。</span>
          </div>
          <div class="field span-2">
            <label for="settings-min-score">最低匹配度</label>
            <div class="range-row">
              <input id="settings-min-score" name="minScore" type="range" min="0" max="100" step="1" value="${esc(prefs.minScore)}" />
              <span class="range-value" id="settings-min-score-value">${esc(prefs.minScore)}</span>
            </div>
            <span class="field-hint">匹配度会综合标题关键词、描述、技能、城市和薪资；低于这个分数的职位会被过滤。默认 35 分。</span>
          </div>
          <div class="field">
            <label for="settings-min-delay">最小投递间隔（秒）</label>
            <input id="settings-min-delay" name="minDelaySec" type="number" min="2" max="120" step="1" value="${esc(prefs.minDelaySec)}" />
            <span class="field-hint">任务中两次投递之间的最短等待时间，最低 2 秒。</span>
          </div>
          <div class="field">
            <label for="settings-max-delay">最大投递间隔（秒）</label>
            <input id="settings-max-delay" name="maxDelaySec" type="number" min="2" max="300" step="1" value="${esc(prefs.maxDelaySec)}" />
            <span class="field-hint">每次投递会在最小和最大间隔之间随机等待；建议保留 5 秒以上。</span>
          </div>
        </div>
        <div style="margin-top:8px">
          <label class="switch-row">
            <input type="checkbox" name="showBrowser" ${prefs.showBrowser ? 'checked' : ''} />
            <span class="switch"></span>
            <span class="switch-text">
              <strong>运行时显示浏览器窗口</strong>
              <span>建议保持开启。关闭后使用无界面浏览器，可能更容易触发平台安全验证；登录时始终会显示窗口。</span>
            </span>
          </label>
          <label class="switch-row">
            <input type="checkbox" name="autoUploadResume" ${prefs.autoUploadResume ? 'checked' : ''} />
            <span class="switch"></span>
            <span class="switch-text">
              <strong>投递时自动上传简历附件</strong>
              <span>如果平台的投递确认弹窗中出现文件上传入口，会自动使用「我的简历」中上传的文件。</span>
            </span>
          </label>
        </div>
      </div>

      <div class="card card-pad">
        <div class="section-head">
          <div>
            <h2>启用的招聘平台</h2>
            <p>未勾选的平台不会参与搜索和投递。</p>
          </div>
        </div>
        <div class="check-grid">${platformChecks}</div>
      </div>

      <div class="card card-pad">
        <div class="section-head">
          <div>
            <h2>招呼语模板</h2>
            <p>在 BOSS直聘「立即沟通」后发送，部分需要主动沟通的职位也会使用。</p>
          </div>
          <button class="btn btn-ghost btn-sm" type="button" data-action="reset-greeting">恢复默认</button>
        </div>
        <div class="field">
          <label for="settings-greeting">模板内容</label>
          <textarea id="settings-greeting" name="greetingTemplate" rows="4" placeholder="写上你的招呼语…">${esc(prefs.greetingTemplate)}</textarea>
          <div class="chip-row" style="margin-top:2px">${variableChips}</div>
          <span class="field-hint">点击变量可插入到光标位置；未识别的变量会被移除。留空会使用默认模板。</span>
        </div>
        <div class="greeting-preview">
          <span>预览</span>
          <p id="greeting-preview-text">${esc(buildLocalGreetingPreview(prefs.greetingTemplate))}</p>
        </div>
      </div>

      <div class="form-footer">
        <div class="form-footer-note">
          <span class="unsaved-indicator ${ui.formDirty ? '' : 'hidden'}" data-dirty-indicator>有未保存的更改</span>
          <span>保存后，新的设置会用于下一次任务。</span>
        </div>
        <button class="btn btn-primary" type="submit" data-save-button>保存设置</button>
      </div>
    </form>`;
}
