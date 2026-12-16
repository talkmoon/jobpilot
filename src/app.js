import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { PUBLIC_DIR } from './config.js';
import {
  DEFAULT_GREETING,
  normalizePreferences,
  normalizeProfile,
} from './defaults.js';
import { UserFacingError } from './errors.js';
import { GREETING_VARIABLES } from './greeting.js';
import { PLATFORM_META, PLATFORM_ORDER } from './platforms/meta.js';
import {
  RESUME_EXTENSIONS,
  RESUME_MAX_BYTES,
  extractResumeText,
  isSupportedResume,
  resumeExtension,
} from './resume.js';
import { nowIso, todayKey } from './utils.js';

function repairFileName(name) {
  const raw = String(name || 'resume');
  if (/[ÃÂ]|[\u0080-\u00ff]/.test(raw)) {
    try {
      const decoded = Buffer.from(raw, 'latin1').toString('utf8');
      if (decoded && !decoded.includes('\ufffd')) return decoded;
    } catch {
      // 保持原文件名。
    }
  }
  return raw;
}

function publicResumeFile(resumeFile) {
  if (!resumeFile) return null;
  return {
    name: resumeFile.name,
    size: resumeFile.size,
    uploadedAt: resumeFile.uploadedAt,
  };
}

function publicProfile(profile) {
  return { ...profile, resumeFile: publicResumeFile(profile.resumeFile) };
}

export function createApp({ runtime }) {
  const { store, browserManager, runner, workflow } = runtime;
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    );
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (!origin) return next();
    try {
      if (new URL(origin).host === req.headers.host) return next();
    } catch {
      // 无效的 Origin 头部按跨站请求处理。
    }
    return res.status(403).json({ error: '拒绝跨站请求' });
  });
  app.use(express.json({ limit: '2mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: RESUME_MAX_BYTES, files: 1 },
  });

  function bodyObject(req) {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new UserFacingError('请求内容格式不正确');
    }
    return req.body;
  }

  function platformSummary(id) {
    const meta = PLATFORM_META[id];
    const state = store.data.platforms[id];
    return {
      ...meta,
      enabled: store.data.preferences.platforms.includes(id),
      loggedIn: state.loggedIn,
      lastLoginAt: state.lastLoginAt,
      lastError: state.lastError,
      lastErrorAt: state.lastErrorAt,
      lastTaskAt: state.lastTaskAt,
      browserOpen: browserManager.isOpen(id),
      browserHeadless: Boolean(browserManager.isHeadless(id)),
      loginPending: browserManager.isLoginPending(id),
    };
  }

  function rejectWhileLoginPending(res) {
    const pendingId = PLATFORM_ORDER.find((id) => browserManager.isLoginPending(id));
    if (!pendingId) return false;
    res.status(409).json({
      error: `请先在「平台账号」完成 ${PLATFORM_META[pendingId].name} 的登录确认，或关闭登录窗口后再开始任务`,
    });
    return true;
  }

  function buildState() {
    const data = store.data;
    const jobs = data.jobs;
    const applications = data.applications;
    const today = todayKey();
    const todayApplications = applications.filter((application) => {
      if (application.status !== 'applied') return false;
      const date = new Date(application.createdAt);
      return !Number.isNaN(date.getTime()) && todayKey(date) === today;
    });
    const stats = {
      jobsTotal: jobs.length,
      newJobs: jobs.filter((job) => job.status === 'new').length,
      appliedJobs: jobs.filter((job) => job.status === 'applied').length,
      attentionJobs: jobs.filter((job) => job.status === 'attention').length,
      failedJobs: jobs.filter((job) => job.status === 'failed').length,
      skippedJobs: jobs.filter((job) => job.status === 'skipped').length,
      todayApplied: todayApplications.length,
      totalApplied: applications.filter((application) => application.status === 'applied').length,
      enabledPlatforms: data.preferences.platforms.length,
      confirmedPlatforms: PLATFORM_ORDER.filter(
        (id) => data.platforms[id]?.loggedIn === 'confirmed',
      ).length,
      browserOpenCount: browserManager.openIds().length,
    };
    const activeTask = runner.activeTask();
    const tasks = data.tasks.slice(0, 20).map((task) => ({
      ...task,
      logs: task.logs.slice(-200),
    }));
    return {
      app: { name: 'JobPilot', version: '0.2.0' },
      profile: publicProfile(data.profile),
      preferences: data.preferences,
      defaults: { greetingTemplate: DEFAULT_GREETING, greetingVariables: GREETING_VARIABLES },
      platforms: PLATFORM_ORDER.map(platformSummary),
      jobs,
      applications,
      tasks,
      activeTask,
      queuedCount: runner.queuedCount(),
      stats,
      dataDir: runtime.dataDir,
      bossExtension: {
        connected: Boolean(runtime.bossExtensionBridge?.isConnected()),
        extensionDir: runtime.bossExtensionBridge?.extensionDir || '',
      },
    };
  }

  function findJob(jobId) {
    return store.data.jobs.find((job) => job.id === jobId) || null;
  }

  function enqueueTask(res, spec) {
    const task = runner.enqueue(spec);
    res.status(202).json({ task });
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, name: 'JobPilot', time: nowIso() });
  });

  app.get('/api/state', (req, res) => {
    res.json(buildState());
  });

  app.put('/api/profile', (req, res) => {
    const body = bodyObject(req);
    store.data.profile = normalizeProfile({ ...store.data.profile, ...body });
    store.save();
    res.json({ profile: publicProfile(store.data.profile) });
  });

  app.put('/api/preferences', (req, res) => {
    const body = bodyObject(req);
    store.data.preferences = normalizePreferences({ ...store.data.preferences, ...body });
    store.save();
    res.json({ preferences: store.data.preferences });
  });

  app.post('/api/resume/upload', upload.single('file'), async (req, res) => {
    if (!req.file) throw new UserFacingError('请选择要上传的简历文件');
    const originalName = repairFileName(req.file.originalname);
    if (!isSupportedResume(originalName)) {
      throw new UserFacingError('仅支持 PDF、DOCX、TXT、MD 格式的简历');
    }
    if (!RESUME_EXTENSIONS.includes(resumeExtension(originalName))) {
      throw new UserFacingError('仅支持 PDF、DOCX、TXT、MD 格式的简历');
    }
    const text = await extractResumeText(req.file.buffer, originalName);
    const uploadsDirectory = path.join(runtime.dataDir, 'uploads');
    fs.mkdirSync(uploadsDirectory, { recursive: true });
    const storedName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${resumeExtension(originalName)}`;
    fs.writeFileSync(path.join(uploadsDirectory, storedName), req.file.buffer);
    store.data.profile.resumeFile = {
      name: originalName.slice(0, 160),
      storedName,
      size: req.file.size,
      uploadedAt: nowIso(),
    };
    if (text) store.data.profile.resumeText = text;
    store.save();
    res.json({
      resumeFile: publicResumeFile(store.data.profile.resumeFile),
      resumeText: text,
      chars: text.length,
      profile: publicProfile(store.data.profile),
      warning: text ? '' : '没有从文件中提取到文字，可能是扫描件；可以手动粘贴简历正文',
    });
  });

  app.post('/api/search', (req, res) => {
    if (rejectWhileLoginPending(res)) return;
    const reason = workflow.searchBlockReason();
    if (reason) return res.status(400).json({ error: reason });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const platforms = Array.isArray(body.platforms)
      ? body.platforms.filter((id) => PLATFORM_ORDER.includes(id))
      : null;
    return enqueueTask(res, {
      type: 'search',
      title: '搜索职位',
      run: (ctx) => workflow.runSearchTask(ctx, { platformIds: platforms }),
    });
  });

  app.post('/api/autopilot', (req, res) => {
    if (rejectWhileLoginPending(res)) return;
    const reason = workflow.searchBlockReason();
    if (reason) return res.status(400).json({ error: reason });
    enqueueTask(res, {
      type: 'autopilot',
      title: store.data.preferences.mode === 'auto' ? '一键自动求职' : '一键搜索匹配职位',
      run: (ctx) => workflow.runAutopilot(ctx),
    });
  });

  app.post('/api/jobs/apply', (req, res) => {
    if (rejectWhileLoginPending(res)) return;
    const body = bodyObject(req);
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : [];
    if (!ids.length) return res.status(400).json({ error: '请先选择要投递的职位' });
    if (ids.length > 50) return res.status(400).json({ error: '一次最多投递 50 个职位，请分批选择' });
    const jobs = ids.map(findJob).filter(Boolean).filter((job) => job.status === 'new');
    if (!jobs.length) return res.status(409).json({ error: '所选职位都已处理，请刷新页面' });
    return enqueueTask(res, {
      type: 'apply',
      title: `批量投递 ${jobs.length} 个职位`,
      run: (ctx) => workflow.runApplyTask(ctx, { jobIds: jobs.map((job) => job.id), allowRetry: false }),
    });
  });

  app.post('/api/jobs/:id/apply', (req, res) => {
    if (rejectWhileLoginPending(res)) return;
    const job = findJob(req.params.id);
    if (!job) return res.status(404).json({ error: '职位不存在，可能已被清理' });
    if (job.status === 'applied') return res.status(409).json({ error: '该职位已经投递过' });
    if (job.status === 'skipped') return res.status(409).json({ error: '该职位已被忽略，请先恢复后再投递' });
    const allowRetry = ['attention', 'failed'].includes(job.status);
    return enqueueTask(res, {
      type: 'apply',
      title: `${allowRetry ? '重试投递' : '投递'}：${job.title}`,
      run: (ctx) => workflow.runApplyTask(ctx, { jobIds: [job.id], allowRetry }),
    });
  });

  app.post('/api/jobs/:id/skip', (req, res) => {
    const job = findJob(req.params.id);
    if (!job) return res.status(404).json({ error: '职位不存在' });
    if (job.status === 'applied') return res.status(409).json({ error: '已投递的职位不能忽略' });
    job.status = 'skipped';
    store.save();
    res.json({ job });
  });

  app.post('/api/jobs/:id/restore', (req, res) => {
    const job = findJob(req.params.id);
    if (!job) return res.status(404).json({ error: '职位不存在' });
    if (job.status === 'skipped') job.status = 'new';
    store.save();
    res.json({ job });
  });

  app.post('/api/jobs/:id/open', async (req, res) => {
    if (rejectWhileLoginPending(res)) return;
    if (runner.isRunning()) {
      return res.status(409).json({ error: '任务运行中，请等待完成或停止任务后再打开浏览器' });
    }
    const job = findJob(req.params.id);
    if (!job) return res.status(404).json({ error: '职位不存在' });
    const target = job.openUrl || job.url;
    if (!target) return res.status(400).json({ error: '该职位缺少可打开的链接' });
    await browserManager.openUrl(job.platform, target);
    res.json({ ok: true });
  });

  app.post('/api/platforms/:id/login', async (req, res) => {
    if (runner.isRunning()) {
      return res.status(409).json({ error: '任务运行中，请等待完成或停止任务后再打开登录窗口' });
    }
    const id = req.params.id;
    if (!PLATFORM_META[id]) return res.status(404).json({ error: '未知平台' });
    const result = await browserManager.openLogin(id);
    res.json({ ok: true, reused: result.reused });
  });

  app.post('/api/platforms/:id/browser', async (req, res) => {
    if (runner.isRunning()) {
      return res.status(409).json({ error: '任务运行中，请等待完成后再打开浏览器' });
    }
    const id = req.params.id;
    if (!PLATFORM_META[id]) return res.status(404).json({ error: '未知平台' });
    if (id !== 'boss') {
      return res.status(400).json({ error: '当前只有 BOSS直聘 支持直接打开专用浏览器' });
    }
    const result = await browserManager.openBossBrowser();
    res.json({ ok: true, reused: result.reused });
  });

  app.post('/api/platforms/:id/login/confirm', async (req, res) => {
    if (runner.isRunning()) {
      return res.status(409).json({ error: '任务运行中，请等待完成后再确认登录' });
    }
    const id = req.params.id;
    if (!PLATFORM_META[id]) return res.status(404).json({ error: '未知平台' });
    await browserManager.confirmLogin(id);
    const state = store.data.platforms[id];
    state.loggedIn = 'confirmed';
    state.lastLoginAt = nowIso();
    state.lastError = '';
    state.lastErrorAt = null;
    store.save();
    res.json({ ok: true, platform: platformSummary(id) });
  });

  app.post('/api/platforms/:id/close', async (req, res) => {
    if (runner.isRunning()) {
      return res.status(409).json({ error: '任务运行中，请等待完成后再关闭浏览器' });
    }
    const id = req.params.id;
    if (!PLATFORM_META[id]) return res.status(404).json({ error: '未知平台' });
    await browserManager.close(id);
    res.json({ ok: true });
  });

  app.post('/api/tasks/:id/cancel', (req, res) => {
    const result = runner.cancel(req.params.id);
    if (!result.ok) return res.status(409).json({ error: result.error || '无法取消任务' });
    res.json(result);
  });

  app.post('/api/applications/:id/mark-applied', (req, res) => {
    const application = store.data.applications.find((item) => item.id === req.params.id);
    if (!application) return res.status(404).json({ error: '投递记录不存在' });
    if (application.status !== 'applied') {
      application.status = 'applied';
      application.manual = true;
      application.message = `${application.message ? `${application.message}；` : ''}已手动确认完成`.slice(0, 600);
    }
    const job = findJob(application.jobId);
    if (job) job.status = 'applied';
    store.save();
    res.json({ application });
  });

  app.get('/api/screenshots/:name', (req, res) => {
    const name = req.params.name;
    if (!/^[A-Za-z0-9._-]+\.(?:png|jpe?g|webp)$/i.test(name)) {
      return res.status(400).json({ error: '文件名不合法' });
    }
    const filePath = path.join(runtime.dataDir, 'screenshots', name);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: '截图不存在' });
    res.sendFile(filePath);
  });

  app.use(express.static(PUBLIC_DIR, { etag: true, maxAge: 0 }));
  app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: '简历文件不能超过 10MB' });
      }
      return res.status(400).json({ error: `上传失败：${error.message}` });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: '请求内容不是有效的 JSON' });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: '请求内容过大' });
    }
    if (error instanceof UserFacingError) {
      return res.status(400).json({ error: error.message });
    }
    if (error?.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: '简历文件不能超过 10MB' });
    }
    const status = Number.isInteger(error?.status) && error.status >= 400 ? error.status : 500;
    if (status >= 500) console.error(error);
    return res.status(status).json({ error: error?.message || '服务器内部错误' });
  });

  return app;
}
