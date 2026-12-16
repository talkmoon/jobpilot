import crypto from 'node:crypto';
import { NeedsAttentionError, TaskCancelledError, UserFacingError } from './errors.js';
import { logTime, nowIso, sleep } from './utils.js';

const MAX_TASKS = 120;
const MAX_LOGS = 500;
const MAX_QUEUE = 20;

export class TaskRunner {
  constructor({ store, logger = console }) {
    this.store = store;
    this.logger = logger;
    this.queue = [];
    this.current = null;
    this.cancelRequested = new Set();
  }

  get data() {
    return this.store.data;
  }

  getTask(taskId) {
    return this.data.tasks.find((task) => task.id === taskId) || null;
  }

  activeTask() {
    return this.data.tasks.find((task) => task.status === 'running') || null;
  }

  queuedCount() {
    return this.queue.length;
  }

  isRunning() {
    return Boolean(this.current);
  }

  enqueue({ type, title, run }) {
    if (this.queue.length >= MAX_QUEUE) {
      throw new UserFacingError('任务队列已满，请等待当前任务完成');
    }
    if (typeof run !== 'function') throw new Error('任务缺少执行函数');
    const task = {
      id: crypto.randomUUID(),
      type: type || 'task',
      title: title || '任务',
      status: 'queued',
      logs: [],
      createdAt: nowIso(),
      startedAt: null,
      finishedAt: null,
      error: null,
      result: null,
    };
    this.data.tasks.unshift(task);
    this.#prune();
    this.store.save();
    this.queue.push({ taskId: task.id, run });
    this.#processNext();
    return task;
  }

  cancel(taskId) {
    const task = this.getTask(taskId);
    if (!task) return { ok: false, error: '任务不存在' };
    if (task.status === 'queued') {
      this.queue = this.queue.filter((item) => item.taskId !== taskId);
      task.status = 'cancelled';
      task.finishedAt = nowIso();
      task.error = null;
      task.logs.push({ time: logTime(), text: '任务在开始前被取消' });
      this.store.save();
      return { ok: true, status: 'cancelled' };
    }
    if (task.status === 'running') {
      this.cancelRequested.add(taskId);
      task.logs.push({ time: logTime(), text: '收到取消请求，将在当前步骤结束后停止' });
      this.#capLogs(task);
      this.store.save();
      return { ok: true, status: 'cancelling' };
    }
    return { ok: false, error: '任务已经结束，无法取消' };
  }

  #prune() {
    if (this.data.tasks.length > MAX_TASKS) {
      this.data.tasks.length = MAX_TASKS;
    }
  }

  #capLogs(task) {
    if (task.logs.length > MAX_LOGS) {
      task.logs.splice(0, task.logs.length - MAX_LOGS);
    }
  }

  #log(task, text) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    task.logs.push({ time: logTime(), text: clean.slice(0, 1200) });
    this.#capLogs(task);
    this.store.save();
    if (this.logger?.debug) this.logger.debug(`[任务 ${task.title}] ${clean}`);
  }

  #isCancelled(taskId) {
    return this.cancelRequested.has(taskId);
  }

  #throwIfCancelled(taskId) {
    if (this.#isCancelled(taskId)) throw new TaskCancelledError();
  }

  #makeContext(task) {
    const taskId = task.id;
    return {
      taskId,
      task,
      log: (text) => this.#log(task, text),
      cancelled: () => this.#isCancelled(taskId),
      throwIfCancelled: () => this.#throwIfCancelled(taskId),
      sleep: async (ms) => {
        const end = Date.now() + Math.max(0, ms);
        while (Date.now() < end) {
          this.#throwIfCancelled(taskId);
          await sleep(Math.min(300, Math.max(0, end - Date.now())));
        }
        this.#throwIfCancelled(taskId);
      },
      store: this.store,
    };
  }

  async #processNext() {
    if (this.current) return;
    const next = this.queue.shift();
    if (!next) return;
    const task = this.getTask(next.taskId);
    if (!task || task.status !== 'queued') {
      this.#processNext();
      return;
    }
    this.current = { taskId: task.id };
    task.status = 'running';
    task.startedAt = nowIso();
    this.store.save();
    this.#log(task, '任务开始');
    const ctx = this.#makeContext(task);
    try {
      const result = await next.run(ctx);
      if (this.#isCancelled(task.id)) {
        task.status = 'cancelled';
        task.result = result ?? null;
        this.#log(task, '任务已取消');
      } else {
        task.status = 'succeeded';
        task.result = result ?? null;
        this.#log(task, '任务完成');
      }
    } catch (error) {
      const cancelled = this.#isCancelled(task.id);
      const attention =
        error instanceof NeedsAttentionError || error?.name === 'NeedsAttentionError';
      if (error?.name === 'TaskCancelledError' || (cancelled && !attention)) {
        task.status = 'cancelled';
        task.error = null;
        this.#log(task, '任务已取消');
      } else if (attention) {
        task.status = 'attention';
        task.error = error.message || '任务需要处理';
        this.#log(task, `需要处理：${task.error}`);
      } else {
        task.status = 'failed';
        task.error = error?.message || String(error);
        this.#log(task, `任务失败：${task.error}`);
      }
    } finally {
      task.finishedAt = nowIso();
      this.cancelRequested.delete(task.id);
      this.current = null;
      this.store.save();
      if (this.queue.length) {
        void this.#processNext();
      }
    }
  }
}
