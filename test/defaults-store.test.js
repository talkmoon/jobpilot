import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GREETING,
  normalizeData,
  normalizePreferences,
  normalizeProfile,
} from '../src/defaults.js';
import { JsonStore } from '../src/store.js';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(process.cwd(), 'test', `.tmp-${prefix}-`));
}

test('normalizePreferences clamps and sanitizes values', () => {
  const preferences = normalizePreferences({
    keywords: '前端开发, React',
    cities: ['上海', '杭州', '上海'],
    platforms: ['boss', 'unknown', 'liepin'],
    mode: 'auto',
    dailyLimit: '500',
    pagesPerPlatform: '9',
    minScore: '120',
    minDelaySec: '10',
    maxDelaySec: '5',
    salaryMin: '-3',
    excludeKeywords: '外包，驻场',
    showBrowser: 'false',
    autoUploadResume: 'false',
    greetingTemplate: '   ',
  });
  assert.deepEqual(preferences.keywords, ['前端开发', 'React']);
  assert.deepEqual(preferences.cities, ['上海', '杭州']);
  assert.deepEqual(preferences.excludeKeywords, ['外包', '驻场']);
  assert.deepEqual(preferences.platforms, ['boss', 'liepin']);
  assert.equal(preferences.mode, 'auto');
  assert.equal(preferences.dailyLimit, 100);
  assert.equal(preferences.pagesPerPlatform, 3);
  assert.equal(preferences.minScore, 100);
  assert.equal(preferences.minDelaySec, 10);
  assert.equal(preferences.maxDelaySec, 10);
  assert.equal(preferences.salaryMin, 0);
  assert.equal(preferences.showBrowser, false);
  assert.equal(preferences.autoUploadResume, false);
  assert.equal(preferences.greetingTemplate, DEFAULT_GREETING);
});

test('normalizePreferences defaults to safe confirmation mode', () => {
  const preferences = normalizePreferences({});
  assert.equal(preferences.mode, 'confirm');
  assert.deepEqual(preferences.platforms, ['boss', 'liepin', 'zhaopin', 'job51']);
  assert.equal(preferences.showBrowser, true);
});

test('normalizeProfile trims fields and sanitizes resume file metadata', () => {
  const profile = normalizeProfile({
    name: '  张三  ',
    skills: 'React\nVue',
    resumeText: ' 第一行\r\n第二行 ',
    resumeFile: { name: '我的简历.pdf', storedName: '../../evil.pdf', size: '2048', uploadedAt: '2026-01-02T00:00:00.000Z' },
  });
  assert.equal(profile.name, '张三');
  assert.equal(profile.skills, 'React Vue');
  assert.equal(profile.resumeText, '第一行\n第二行');
  assert.equal(profile.resumeFile.storedName, 'evil.pdf');
  assert.equal(profile.resumeFile.size, 2048);
  assert.equal(normalizeProfile({ resumeFile: { storedName: '' } }).resumeFile, null);
});

test('JsonStore persists updates and backs up corrupt files', () => {
  const dir = tempDir('store');
  try {
    const file = path.join(dir, 'jobpilot.json');
    const store = new JsonStore(file);
    assert.deepEqual(store.data.preferences.platforms, ['boss', 'liepin', 'zhaopin', 'job51']);
    store.update((data) => {
      data.profile.name = '王五';
      data.preferences.keywords = ['前端开发'];
    });
    const reloaded = new JsonStore(file);
    assert.equal(reloaded.data.profile.name, '王五');
    assert.deepEqual(reloaded.data.preferences.keywords, ['前端开发']);

    fs.writeFileSync(file, '{ broken json', 'utf8');
    const warn = console.warn;
    console.warn = () => {};
    try {
      const recovered = new JsonStore(file);
      assert.equal(recovered.data.profile.name, '');
      const backups = fs.readdirSync(dir).filter((name) => name.startsWith('jobpilot.json.broken-'));
      assert.equal(backups.length, 1);
    } finally {
      console.warn = warn;
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeData marks running tasks as interrupted', () => {
  const data = normalizeData({
    tasks: [
      { id: 't1', type: 'search', title: '搜索', status: 'running', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 't2', status: 'succeeded', createdAt: '2026-01-02T00:00:00.000Z' },
    ],
  });
  assert.equal(data.tasks[0].id, 't2');
  assert.equal(data.tasks[1].status, 'interrupted');
  assert.equal(data.tasks[1].error, '服务重启，任务已中断');
});
