import path from 'node:path';
import { PLATFORM_ORDER } from './platforms/meta.js';
import {
  clampInt,
  clampNumber,
  cleanLine,
  cleanText,
  isPlainObject,
  nowIso,
  splitList,
  toBool,
} from './utils.js';

export const DATA_VERSION = 1;

export const DEFAULT_GREETING =
  '您好，我是{name}，{experience}，熟悉{skills}。看到贵公司正在招聘{jobTitle}，我的经历与岗位比较匹配，期待有机会进一步沟通，谢谢！';

export const JOB_STATUSES = ['new', 'applied', 'attention', 'failed', 'skipped'];
export const APPLICATION_STATUSES = ['applied', 'already', 'needs_attention', 'failed'];
export const TASK_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'attention',
  'cancelled',
  'interrupted',
];

export function defaultPreferences() {
  return {
    keywords: [],
    cities: [],
    salaryMin: 0,
    excludeKeywords: [],
    platforms: [...PLATFORM_ORDER],
    mode: 'confirm',
    dailyLimit: 20,
    pagesPerPlatform: 1,
    minScore: 35,
    greetingTemplate: DEFAULT_GREETING,
    showBrowser: true,
    minDelaySec: 6,
    maxDelaySec: 12,
    autoUploadResume: true,
  };
}

export function defaultProfile() {
  return {
    name: '',
    title: '',
    years: '',
    degree: '',
    city: '',
    phone: '',
    email: '',
    skills: '',
    summary: '',
    resumeText: '',
    resumeFile: null,
  };
}

export function defaultPlatformState() {
  return {
    loggedIn: 'unknown',
    lastLoginAt: null,
    lastError: '',
    lastErrorAt: null,
    lastTaskAt: null,
  };
}

export function defaultPlatformStates() {
  return Object.fromEntries(PLATFORM_ORDER.map((id) => [id, defaultPlatformState()]));
}

export function defaultData() {
  return {
    version: DATA_VERSION,
    profile: defaultProfile(),
    preferences: defaultPreferences(),
    platforms: defaultPlatformStates(),
    jobs: [],
    applications: [],
    tasks: [],
  };
}

function scopedText(value, maxLength) {
  return typeof value === 'string' ? cleanLine(value).slice(0, maxLength) : '';
}

function scopedMultiline(value, maxLength) {
  return typeof value === 'string' ? cleanText(value).slice(0, maxLength) : '';
}

export function normalizeProfile(input) {
  const source = isPlainObject(input) ? input : {};
  let resumeFile = null;
  if (isPlainObject(source.resumeFile) && typeof source.resumeFile.storedName === 'string') {
    const storedName = path.basename(source.resumeFile.storedName);
    if (storedName && storedName !== '.' && storedName !== '..') {
      resumeFile = {
        name: scopedText(source.resumeFile.name, 160) || storedName,
        storedName,
        size: clampInt(source.resumeFile.size, 0, 50 * 1024 * 1024, 0),
        uploadedAt: typeof source.resumeFile.uploadedAt === 'string' ? source.resumeFile.uploadedAt : nowIso(),
      };
    }
  }
  return {
    name: scopedText(source.name, 60),
    title: scopedText(source.title, 80),
    years: scopedText(source.years, 20),
    degree: scopedText(source.degree, 30),
    city: scopedText(source.city, 40),
    phone: scopedText(source.phone, 40),
    email: scopedText(source.email, 120),
    skills: scopedText(source.skills, 600),
    summary: scopedMultiline(source.summary, 3000),
    resumeText: scopedMultiline(source.resumeText, 120000),
    resumeFile,
  };
}

export function normalizePreferences(input) {
  const source = isPlainObject(input) ? input : {};
  const base = defaultPreferences();
  const read = (key) => (source[key] === undefined ? base[key] : source[key]);
  const platformsSource = source.platforms === undefined ? base.platforms : source.platforms;
  const platforms = splitList(platformsSource).filter((id) => PLATFORM_ORDER.includes(id));

  const minDelaySec = clampInt(read('minDelaySec'), 2, 120, base.minDelaySec);
  const maxDelaySec = clampInt(read('maxDelaySec'), minDelaySec, 300, Math.max(minDelaySec, base.maxDelaySec));
  const greetingTemplate = scopedMultiline(read('greetingTemplate'), 1000);

  return {
    keywords: splitList(read('keywords')).slice(0, 20),
    cities: splitList(read('cities')).slice(0, 20),
    salaryMin: clampNumber(read('salaryMin'), 0, 500, base.salaryMin),
    excludeKeywords: splitList(read('excludeKeywords')).slice(0, 50),
    platforms: [...new Set(platforms)],
    mode: read('mode') === 'auto' ? 'auto' : 'confirm',
    dailyLimit: clampInt(read('dailyLimit'), 1, 100, base.dailyLimit),
    pagesPerPlatform: clampInt(read('pagesPerPlatform'), 1, 3, base.pagesPerPlatform),
    minScore: clampInt(read('minScore'), 0, 100, base.minScore),
    greetingTemplate: greetingTemplate || base.greetingTemplate,
    showBrowser: toBool(read('showBrowser'), base.showBrowser),
    minDelaySec,
    maxDelaySec,
    autoUploadResume: toBool(read('autoUploadResume'), base.autoUploadResume),
  };
}

export function normalizePlatformStates(input) {
  const states = defaultPlatformStates();
  if (!isPlainObject(input)) return states;
  for (const id of PLATFORM_ORDER) {
    const raw = input[id];
    if (!isPlainObject(raw)) continue;
    states[id] = {
      loggedIn: raw.loggedIn === 'confirmed' ? 'confirmed' : 'unknown',
      lastLoginAt: typeof raw.lastLoginAt === 'string' ? raw.lastLoginAt : null,
      lastError: typeof raw.lastError === 'string' ? raw.lastError.slice(0, 500) : '',
      lastErrorAt: typeof raw.lastErrorAt === 'string' ? raw.lastErrorAt : null,
      lastTaskAt: typeof raw.lastTaskAt === 'string' ? raw.lastTaskAt : null,
    };
  }
  return states;
}

function normalizeJob(raw) {
  if (!isPlainObject(raw) || !raw.id || !raw.platform) return null;
  const url = typeof raw.url === 'string' ? raw.url : '';
  return {
    id: String(raw.id),
    platform: String(raw.platform),
    externalId: String(raw.externalId ?? ''),
    url,
    openUrl: typeof raw.openUrl === 'string' && raw.openUrl ? raw.openUrl : url,
    title: cleanLine(raw.title).slice(0, 200),
    company: cleanLine(raw.company).slice(0, 160),
    salary: cleanLine(raw.salary).slice(0, 80),
    city: cleanLine(raw.city).slice(0, 80),
    experience: cleanLine(raw.experience).slice(0, 80),
    degree: cleanLine(raw.degree).slice(0, 80),
    tags: splitList(raw.tags).slice(0, 20),
    description: cleanText(raw.description).slice(0, 4000),
    recruiter: cleanLine(raw.recruiter).slice(0, 120),
    matchScore: clampInt(raw.matchScore, 0, 100, 0),
    matchReasons: splitList(raw.matchReasons).slice(0, 8),
    matchedSkills: splitList(raw.matchedSkills).slice(0, 20),
    sourceKeyword: cleanLine(raw.sourceKeyword).slice(0, 80),
    sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl.slice(0, 1500) : '',
    discoveredAt: typeof raw.discoveredAt === 'string' ? raw.discoveredAt : nowIso(),
    lastSeenAt: typeof raw.lastSeenAt === 'string' ? raw.lastSeenAt : nowIso(),
    status: JOB_STATUSES.includes(raw.status) ? raw.status : 'new',
  };
}

function normalizeApplication(raw) {
  if (!isPlainObject(raw) || !raw.id) return null;
  return {
    id: String(raw.id),
    jobId: String(raw.jobId ?? ''),
    platform: String(raw.platform ?? ''),
    title: cleanLine(raw.title).slice(0, 200),
    company: cleanLine(raw.company).slice(0, 160),
    url: typeof raw.url === 'string' ? raw.url : '',
    status: APPLICATION_STATUSES.includes(raw.status) ? raw.status : 'failed',
    message: cleanLine(raw.message).slice(0, 600),
    greetingSent: Boolean(raw.greetingSent),
    screenshot: typeof raw.screenshot === 'string' ? raw.screenshot : null,
    manual: Boolean(raw.manual),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso(),
    durationMs: Number.isFinite(Number(raw.durationMs)) ? Number(raw.durationMs) : null,
  };
}

function normalizeTask(raw) {
  if (!isPlainObject(raw) || !raw.id) return null;
  const status = TASK_STATUSES.includes(raw.status) ? raw.status : 'interrupted';
  const logs = Array.isArray(raw.logs)
    ? raw.logs
        .filter(isPlainObject)
        .slice(-500)
        .map((log) => ({
          time: String(log.time ?? ''),
          text: cleanLine(log.text).slice(0, 1200),
        }))
    : [];
  return {
    id: String(raw.id),
    type: String(raw.type ?? 'task'),
    title: cleanLine(raw.title).slice(0, 160) || '任务',
    status: ['queued', 'running'].includes(status) ? 'interrupted' : status,
    logs,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso(),
    startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
    finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : null,
    error:
      ['queued', 'running'].includes(status)
        ? '服务重启，任务已中断'
        : typeof raw.error === 'string'
          ? raw.error.slice(0, 800)
          : null,
    result: isPlainObject(raw.result) ? raw.result : null,
  };
}

export function normalizeData(input) {
  const base = defaultData();
  if (!isPlainObject(input)) return base;
  base.profile = normalizeProfile(input.profile);
  base.preferences = normalizePreferences(input.preferences);
  base.platforms = normalizePlatformStates(input.platforms);
  base.jobs = Array.isArray(input.jobs)
    ? input.jobs.map(normalizeJob).filter(Boolean).slice(-1500)
    : [];
  base.applications = Array.isArray(input.applications)
    ? input.applications.map(normalizeApplication).filter(Boolean).slice(-3000)
    : [];
  base.tasks = Array.isArray(input.tasks)
    ? input.tasks.map(normalizeTask).filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 120)
    : [];
  return base;
}
