import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NeedsAttentionError, NeedsLoginError, UserFacingError } from './errors.js';
import { buildGreeting } from './greeting.js';
import { isJobMatch, matchJob } from './matcher.js';
import { adapters } from './platforms/index.js';
import { PLATFORM_ORDER } from './platforms/meta.js';
import { nowIso, randomBetween, sanitizeFileSegment, todayKey } from './utils.js';

const MAX_SEARCHES_PER_PLATFORM = 24;
const AUTO_JOB_MAX_AGE_DAYS = 7;
const MAX_STORED_JOBS = 1500;

function isSiteLevelFailure(error) {
  return (
    error?.name === 'NeedsLoginError' ||
    (error?.name === 'NeedsAttentionError' && ['login', 'verification', 'site'].includes(error.kind))
  );
}

export function createWorkflow({
  store,
  browserManager,
  dataDir,
  logger = console,
  platformAdapters = adapters,
  bossExtensionBridge = null,
}) {
  function prefs() {
    return store.data.preferences;
  }

  function todayAppliedCount() {
    const today = todayKey();
    return store.data.applications.filter((application) => {
      if (application.status !== 'applied') return false;
      const date = new Date(application.createdAt);
      return !Number.isNaN(date.getTime()) && todayKey(date) === today;
    }).length;
  }

  function markPlatformError(platformId, error) {
    const state = store.data.platforms[platformId];
    if (!state) return;
    state.lastError = String(error?.message || error).slice(0, 500);
    state.lastErrorAt = nowIso();
    if (error?.name === 'NeedsLoginError' || error?.kind === 'login') {
      state.loggedIn = 'unknown';
    }
    store.save();
  }

  function markPlatformOk(platformId) {
    const state = store.data.platforms[platformId];
    if (!state) return;
    state.lastTaskAt = nowIso();
    state.lastError = '';
    state.lastErrorAt = null;
    store.save();
  }

  function searchBlockReason() {
    const current = prefs();
    if (!current.keywords.length) return '请先在「系统设置」中填写至少一个求职关键词';
    if (!current.platforms.length) return '请先在「系统设置」中至少启用一个招聘平台';
    return '';
  }

  function searchPlan(current) {
    const cities = current.cities.length ? current.cities : [null];
    const plan = [];
    for (const keyword of current.keywords) {
      for (const city of cities) {
        for (let page = 1; page <= current.pagesPerPlatform; page += 1) {
          plan.push({ keyword, city, page });
        }
      }
    }
    return plan;
  }

  async function prepareBossExtension(ctx, adapter) {
    if (store.data.platforms.boss?.loggedIn !== 'confirmed') {
      throw new NeedsLoginError('需要先在「平台账号」完成 BOSS直聘 登录确认');
    }
    await browserManager.ensureBossBrowser?.();
    if (!bossExtensionBridge.isConnected()) {
      ctx.log(`${adapter.name}：正在连接 BOSS 浏览器助手…`);
      await bossExtensionBridge.waitForConnection(15000);
    }
  }

  function pruneJobs() {
    if (store.data.jobs.length <= MAX_STORED_JOBS) return;
    const newJobs = store.data.jobs.filter((job) => job.status === 'new');
    const others = store.data.jobs
      .filter((job) => job.status !== 'new')
      .sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)));
    store.data.jobs = [...newJobs.slice(-Math.max(0, MAX_STORED_JOBS - 500)), ...others.slice(0, 500)];
  }

  function takeScreenshot(page, job) {
    return (async () => {
      try {
        const directory = path.join(dataDir, 'screenshots');
        fs.mkdirSync(directory, { recursive: true });
        const fileName = `${job.platform}-${sanitizeFileSegment(job.externalId || job.id)}-${Date.now()}.png`;
        await page.screenshot({ path: path.join(directory, fileName), fullPage: false, timeout: 10000 });
        return `screenshots/${fileName}`;
      } catch {
        return null;
      }
    })();
  }

  function addApplication(job, { status, message, greetingSent = false, screenshot = null, durationMs = null, manual = false }) {
    const application = {
      id: crypto.randomUUID(),
      jobId: job.id,
      platform: job.platform,
      title: job.title,
      company: job.company,
      url: job.url,
      status,
      message: String(message || '').slice(0, 600),
      greetingSent: Boolean(greetingSent),
      screenshot,
      manual: Boolean(manual),
      createdAt: nowIso(),
      durationMs: Number.isFinite(durationMs) ? Math.round(durationMs) : null,
    };
    store.data.applications.push(application);
    if (store.data.applications.length > 3000) {
      store.data.applications.splice(0, store.data.applications.length - 3000);
    }
    store.save();
    return application;
  }

  async function runSearchTask(ctx, { platformIds = null } = {}) {
    const current = prefs();
    const profile = store.data.profile;
    if (!current.keywords.length) {
      throw new UserFacingError('请先在「系统设置」中填写至少一个求职关键词');
    }
    const requested = platformIds?.length ? platformIds : current.platforms;
    const targets = PLATFORM_ORDER.filter((id) => requested.includes(id));
    if (!targets.length) {
      throw new UserFacingError('请先在「系统设置」中至少启用一个招聘平台');
    }
    const fullPlan = searchPlan(current);
    const plan = fullPlan.slice(0, MAX_SEARCHES_PER_PLATFORM);
    if (fullPlan.length > plan.length) {
      ctx.log(`搜索组合较多，本次每个平台最多执行 ${MAX_SEARCHES_PER_PLATFORM} 次搜索`);
    }

    const stats = {
      platforms: {},
      found: 0,
      added: 0,
      updated: 0,
      scanned: 0,
      skipped: 0,
      skippedReasons: {},
    };
    const platformErrors = [];

    for (const platformId of targets) {
      const adapter = platformAdapters[platformId];
      const platformStats = { scanned: 0, found: 0, added: 0, updated: 0, skipped: 0 };
      const useBossExtension = platformId === 'boss' && Boolean(bossExtensionBridge);
      let page = null;
      if (useBossExtension) {
        try {
          await prepareBossExtension(ctx, adapter);
        } catch (error) {
          markPlatformError(platformId, error);
          ctx.log(`${adapter.name}：${error.message}`);
          stats.platforms[platformId] = platformStats;
          platformErrors.push(error);
          continue;
        }
      } else {
        try {
          page = await browserManager.page(platformId, { headless: !current.showBrowser });
        } catch (error) {
          markPlatformError(platformId, error);
          ctx.log(`${adapter.name}：${error.message}`);
          stats.platforms[platformId] = platformStats;
          platformErrors.push(error);
          continue;
        }
      }

      let siteFailure = null;
      const searchControl = {
        log: ctx.log,
        cancelled: () => ctx.cancelled(),
        throwIfCancelled: () => ctx.throwIfCancelled(),
        visible: !browserManager.isHeadless?.(platformId),
      };
      for (const [index, item] of plan.entries()) {
        if (ctx.cancelled()) break;
        try {
          ctx.log(
            `${adapter.name}：搜索「${item.keyword}」${item.city ? ` · ${item.city}` : ''} · 第 ${item.page} 页`,
          );
          let jobs;
          if (useBossExtension) {
            const url = adapter.searchUrl(item);
            const { jobs: rawJobs } = await bossExtensionBridge.search({
              url,
              keyword: item.keyword,
              city: item.city || '',
              page: item.page,
              log: (text) => ctx.log(`${adapter.name}：${text}`),
              throwIfCancelled: () => ctx.throwIfCancelled(),
            });
            jobs = rawJobs
              .map((raw) => adapter.toJob(raw, item.keyword, { sourceUrl: url }))
              .filter(Boolean);
          } else {
            jobs = await adapter.collect(page, item, searchControl);
          }
          let matchedInPage = 0;
          let addedInPage = 0;
          let updatedInPage = 0;
          for (const job of jobs) {
            platformStats.scanned += 1;
            stats.scanned += 1;
            const match = matchJob(job, profile, current);
            if (!isJobMatch(match, current)) {
              platformStats.skipped += 1;
              stats.skipped += 1;
              const reason = match.excludedReason || `匹配度低于 ${current.minScore}`;
              stats.skippedReasons[reason] = (stats.skippedReasons[reason] || 0) + 1;
              continue;
            }
            matchedInPage += 1;
            const existing = store.data.jobs.find((entry) => entry.id === job.id);
            if (existing) {
              existing.title = job.title || existing.title;
              existing.company = job.company || existing.company;
              existing.salary = job.salary || existing.salary;
              existing.city = job.city || existing.city;
              existing.experience = job.experience || existing.experience;
              existing.degree = job.degree || existing.degree;
              existing.tags = job.tags?.length ? job.tags : existing.tags;
              existing.description = job.description || existing.description;
              existing.recruiter = job.recruiter || existing.recruiter;
              existing.url = job.url || existing.url;
              existing.sourceUrl = job.sourceUrl || existing.sourceUrl;
              existing.sourceKeyword = job.sourceKeyword || existing.sourceKeyword;
              existing.matchScore = match.score;
              existing.matchReasons = match.reasons;
              existing.matchedSkills = match.matchedSkills;
              existing.lastSeenAt = nowIso();
              updatedInPage += 1;
              stats.updated += 1;
            } else {
              store.data.jobs.push({
                ...job,
                matchScore: match.score,
                matchReasons: match.reasons,
                matchedSkills: match.matchedSkills,
                status: 'new',
                discoveredAt: nowIso(),
                lastSeenAt: nowIso(),
              });
              addedInPage += 1;
              stats.added += 1;
            }
          }
          platformStats.found += matchedInPage;
          stats.found += matchedInPage;
          platformStats.added += addedInPage;
          platformStats.updated += updatedInPage;
          ctx.log(
            `${adapter.name}：本页 ${jobs.length} 个，匹配 ${matchedInPage} 个，新增 ${addedInPage} 个，更新 ${updatedInPage} 个`,
          );
          store.save();
        } catch (error) {
          markPlatformError(platformId, error);
          ctx.log(`${adapter.name}：${error.message}`);
          platformErrors.push(error);
          if (isSiteLevelFailure(error) || error?.name === 'NeedsAttentionError') {
            siteFailure = error;
            break;
          }
          siteFailure = error;
          break;
        }
        if (index < plan.length - 1) {
          await ctx.sleep(randomBetween(1200, 2200));
        }
      }
      if (siteFailure) {
        ctx.log(`${adapter.name}：已停止该平台的搜索，请根据提示处理后重试`);
      } else {
        markPlatformOk(platformId);
      }
      stats.platforms[platformId] = platformStats;
      ctx.log(
        `${adapter.name}：共浏览 ${platformStats.scanned} 个，匹配 ${platformStats.found} 个（新增 ${platformStats.added}，更新 ${platformStats.updated}），过滤 ${platformStats.skipped} 个`,
      );
    }

    pruneJobs();
    const topReasons = Object.entries(stats.skippedReasons)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    ctx.log(
      `搜索完成：匹配 ${stats.found} 个，新增 ${stats.added} 个，更新 ${stats.updated} 个，过滤 ${stats.skipped} 个`,
    );
    if (topReasons.length) {
      ctx.log(`主要过滤原因：${topReasons.map(([reason, count]) => `${reason} ×${count}`).join('；')}`);
    }
    if (platformErrors.length === targets.length && targets.length > 0) {
      throw new NeedsAttentionError(platformErrors[0].message || '所有平台的搜索都没有成功，请查看任务日志');
    }
    return stats;
  }

  function autoCandidateJobs() {
    const cutoff = Date.now() - AUTO_JOB_MAX_AGE_DAYS * 24 * 3600 * 1000;
    return store.data.jobs
      .filter((job) => {
        if (job.status !== 'new') return false;
        const seen = new Date(job.lastSeenAt || job.discoveredAt).getTime();
        return Number.isFinite(seen) && seen >= cutoff;
      })
      .sort((a, b) => b.matchScore - a.matchScore);
  }

  async function runApplyTask(ctx, { jobIds = [], auto = false, allowRetry = false } = {}) {
    const current = prefs();
    const profile = store.data.profile;
    const requested = [...new Set(jobIds)];
    let targets = requested
      .map((id) => store.data.jobs.find((job) => job.id === id))
      .filter(Boolean);
    if (!targets.length) {
      throw new UserFacingError('没有可投递的职位');
    }
    if (auto) {
      const cutoff = Date.now() - AUTO_JOB_MAX_AGE_DAYS * 24 * 3600 * 1000;
      targets = targets.filter((job) => {
        if (job.status !== 'new') return false;
        const seen = new Date(job.lastSeenAt || job.discoveredAt).getTime();
        return Number.isFinite(seen) && seen >= cutoff;
      });
    } else {
      targets = targets.filter((job) => job.status !== 'applied');
      if (!allowRetry) targets = targets.filter((job) => job.status === 'new');
    }
    if (!targets.length) {
      ctx.log('没有需要投递的职位（已投递、已忽略或过期职位已跳过）');
      return { attempted: 0, applied: 0, already: 0, needsAttention: 0, failed: 0 };
    }

    targets.sort((a, b) => b.matchScore - a.matchScore);
    const groups = new Map();
    for (const job of targets) {
      if (!groups.has(job.platform)) groups.set(job.platform, []);
      groups.get(job.platform).push(job);
    }
    const orderedGroups = [...groups.entries()].sort(
      (a, b) => Math.max(...b[1].map((job) => job.matchScore)) - Math.max(...a[1].map((job) => job.matchScore)),
    );

    const stats = {
      attempted: 0,
      applied: 0,
      already: 0,
      needsAttention: 0,
      failed: 0,
      dailyLimitReached: false,
    };
    let firstSiteMessage = '';
    const launchErrors = [];
    const resumePath =
      profile.resumeFile?.storedName &&
      fs.existsSync(path.join(dataDir, 'uploads', profile.resumeFile.storedName))
        ? path.join(dataDir, 'uploads', profile.resumeFile.storedName)
        : null;

    for (const [platformId, platformJobs] of orderedGroups) {
      const adapter = platformAdapters[platformId];
      if (!adapter) continue;
      if (auto && todayAppliedCount() >= current.dailyLimit) {
        stats.dailyLimitReached = true;
        ctx.log(`今日自动投递已达上限（${current.dailyLimit} 个），停止本次自动投递`);
        break;
      }
      const useBossExtension = platformId === 'boss' && Boolean(bossExtensionBridge);
      let page = null;
      if (useBossExtension) {
        try {
          await prepareBossExtension(ctx, adapter);
        } catch (error) {
          markPlatformError(platformId, error);
          ctx.log(`${adapter.name}：${error.message}`);
          launchErrors.push(error);
          continue;
        }
      } else {
        try {
          page = await browserManager.page(platformId, { headless: !current.showBrowser });
        } catch (error) {
          markPlatformError(platformId, error);
          ctx.log(`${adapter.name}：${error.message}`);
          launchErrors.push(error);
          continue;
        }
      }

      let stopPlatform = false;
      for (const [index, job] of platformJobs.entries()) {
        if (ctx.cancelled()) break;
        if (auto && todayAppliedCount() >= current.dailyLimit) {
          stats.dailyLimitReached = true;
          ctx.log(`今日自动投递已达上限（${current.dailyLimit} 个），停止本次自动投递`);
          stopPlatform = true;
          break;
        }
        if (job.status === 'applied') {
          ctx.log(`${adapter.name}：跳过已投递的「${job.title}」`);
          continue;
        }
        if (!auto && !allowRetry && job.status !== 'new') continue;
        ctx.log(`${adapter.name}：投递「${job.title}」${job.company ? ` · ${job.company}` : ''}`);
        const startedAt = Date.now();
        const adapterContext = {
          profile,
          prefs: current,
          greeting: buildGreeting(profile, current, job),
          resumePath,
          log: ctx.log,
          takeScreenshot: (targetPage, targetJob) => takeScreenshot(targetPage, targetJob || job),
        };
        try {
          stats.attempted += 1;
          let result;
          if (useBossExtension) {
            if (!job.url) {
              throw new NeedsAttentionError('该职位缺少链接，无法在 BOSS 浏览器中打开', {
                kind: 'job',
              });
            }
            result = await bossExtensionBridge.apply({
              url: job.url,
              greeting: adapterContext.greeting,
              log: (text) => ctx.log(`${adapter.name}：${text}`),
              throwIfCancelled: () => ctx.throwIfCancelled(),
            });
          } else {
            result = await adapter.apply(page, job, adapterContext);
          }
          const successStatus = result.status === 'already' ? 'already' : 'applied';
          job.status = 'applied';
          addApplication(job, {
            status: successStatus,
            message: result.message || (successStatus === 'already' ? '此前已投递' : '投递成功'),
            greetingSent: result.greetingSent,
            screenshot: result.screenshot || null,
            durationMs: Date.now() - startedAt,
          });
          if (successStatus === 'already') stats.already += 1;
          else stats.applied += 1;
          ctx.log(
            `${successStatus === 'already' ? '此前已投递' : '投递成功'}：${job.title}${result.greetingSent ? '（已发送招呼语）' : ''}`,
          );
          markPlatformOk(platformId);
        } catch (error) {
          const attention = error?.name === 'NeedsAttentionError' || error?.name === 'NeedsLoginError';
          job.status = attention ? 'attention' : 'failed';
          addApplication(job, {
            status: attention ? 'needs_attention' : 'failed',
            message: error?.message || String(error),
            screenshot: error?.screenshot || null,
            durationMs: Date.now() - startedAt,
          });
          if (attention) stats.needsAttention += 1;
          else stats.failed += 1;
          ctx.log(`需要处理：${job.title} —— ${error?.message || error}`);
          if (isSiteLevelFailure(error)) {
            markPlatformError(platformId, error);
            firstSiteMessage ||= error.message;
            stopPlatform = true;
            ctx.log(`${adapter.name}：已停止该平台后续投递，请处理后重试`);
          }
        }
        if (stopPlatform || ctx.cancelled()) break;
        const hasMore = index < platformJobs.length - 1;
        if (hasMore) {
          await ctx.sleep(randomBetween(current.minDelaySec, current.maxDelaySec) * 1000);
        }
      }
      if (stopPlatform) continue;
    }

    ctx.log(
      `投递完成：成功 ${stats.applied} 个，此前已投递 ${stats.already} 个，需处理 ${stats.needsAttention} 个，失败 ${stats.failed} 个`,
    );
    if (stats.attempted > 0 && stats.applied + stats.already === 0 && stats.needsAttention > 0) {
      throw new NeedsAttentionError(firstSiteMessage || '本次投递没有成功，请查看任务日志');
    }
    if (stats.attempted > 0 && stats.applied + stats.already === 0 && stats.failed > 0) {
      throw new Error('本次投递全部失败，请查看任务日志');
    }
    if (stats.attempted === 0 && launchErrors.length === orderedGroups.length && orderedGroups.length > 0) {
      throw launchErrors[0];
    }
    return stats;
  }

  async function runAutopilot(ctx) {
    const current = prefs();
    const reason = searchBlockReason();
    if (reason) throw new UserFacingError(reason);
    ctx.log(`一键求职开始，当前模式：${current.mode === 'auto' ? '自动投递' : '确认后投递'}`);
    const searchStats = await runSearchTask(ctx);
    if (ctx.cancelled()) return { search: searchStats, apply: null };
    if (current.mode === 'auto') {
      const candidates = autoCandidateJobs();
      if (!candidates.length) {
        ctx.log('没有符合条件的新职位可自动投递');
        return { search: searchStats, apply: null };
      }
      ctx.log(`自动挑选 ${candidates.length} 个新职位，按匹配度从高到低投递`);
      const applyStats = await runApplyTask(ctx, {
        jobIds: candidates.map((job) => job.id),
        auto: true,
      });
      return { search: searchStats, apply: applyStats };
    }
    ctx.log(`当前为「确认后投递」模式：请在「职位发现」中挑选职位并点击投递`);
    return { search: searchStats, apply: null };
  }

  return {
    runSearchTask,
    runApplyTask,
    runAutopilot,
    searchBlockReason,
    todayAppliedCount,
    markPlatformOk,
    markPlatformError,
    addApplication,
    autoCandidateJobs,
  };
}
