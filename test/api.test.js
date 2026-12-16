import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { createRuntime } from '../src/runtime.js';

let tempDir;
let runtime;
let server;
let base;

before(async () => {
  tempDir = fs.mkdtempSync(path.join(process.cwd(), 'test', '.tmp-api-'));
  runtime = createRuntime({ dataDir: tempDir, logger: { debug() {} } });
  const app = createApp({ runtime });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await runtime.browserManager.closeAll();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('GET /api/state returns initial state and security headers', async () => {
  const response = await fetch(`${base}/api/state`);
  assert.equal(response.status, 200);
  assert.ok(response.headers.get('content-type').includes('application/json'));
  assert.ok(String(response.headers.get('content-security-policy')).includes("default-src 'self'"));
  const body = await response.json();
  assert.equal(body.platforms.length, 4);
  assert.equal(body.preferences.mode, 'confirm');
  assert.equal(body.stats.newJobs, 0);
});

test('POST /api/autopilot validates preconditions before enqueueing', async () => {
  const response = await fetch(`${base}/api/autopilot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.ok(body.error.includes('关键词'));
});

test('PUT /api/preferences normalizes and persists preferences', async () => {
  const response = await fetch(`${base}/api/preferences`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      keywords: '前端开发, React',
      cities: '上海、杭州',
      platforms: ['boss', 'liepin', 'unknown'],
      mode: 'auto',
      dailyLimit: 200,
      pagesPerPlatform: 4,
      minDelaySec: 10,
      maxDelaySec: 5,
      salaryMin: '15',
    }),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.preferences.keywords, ['前端开发', 'React']);
  assert.deepEqual(body.preferences.cities, ['上海', '杭州']);
  assert.deepEqual(body.preferences.platforms, ['boss', 'liepin']);
  assert.equal(body.preferences.dailyLimit, 100);
  assert.equal(body.preferences.pagesPerPlatform, 3);
  assert.equal(body.preferences.minDelaySec, 10);
  assert.equal(body.preferences.maxDelaySec, 10);
  assert.equal(body.preferences.mode, 'auto');
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.preferences.mode, 'auto');
});

test('resume upload extracts text, saves the file, and profile updates preserve it', async () => {
  const form = new FormData();
  form.append('file', new Blob(['张三\n前端开发工程师\n5年经验'], { type: 'text/plain' }), 'resume.txt');
  const upload = await fetch(`${base}/api/resume/upload`, { method: 'POST', body: form });
  assert.equal(upload.status, 200);
  const uploaded = await upload.json();
  assert.equal(uploaded.resumeFile.name, 'resume.txt');
  assert.ok(uploaded.resumeText.includes('张三'));
  assert.ok(fs.existsSync(path.join(tempDir, 'uploads')));

  const profileResponse = await fetch(`${base}/api/profile`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '张三', title: '前端开发工程师', years: '5', skills: 'React' }),
  });
  assert.equal(profileResponse.status, 200);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.profile.name, '张三');
  assert.equal(state.profile.resumeFile.name, 'resume.txt');
  assert.ok(state.profile.resumeText.includes('张三'));
});

test('invalid uploads, unknown jobs and malformed JSON return useful errors', async () => {
  const badForm = new FormData();
  badForm.append('file', new Blob(['x']), 'resume.doc');
  const badUpload = await fetch(`${base}/api/resume/upload`, { method: 'POST', body: badForm });
  assert.equal(badUpload.status, 400);
  assert.ok((await badUpload.json()).error.includes('仅支持'));

  const missingJob = await fetch(`${base}/api/jobs/not-found/apply`, { method: 'POST' });
  assert.equal(missingJob.status, 404);

  const missingTask = await fetch(`${base}/api/tasks/not-found/cancel`, { method: 'POST' });
  assert.equal(missingTask.status, 409);

  const malformed = await fetch(`${base}/api/preferences`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: '{ bad json',
  });
  assert.equal(malformed.status, 400);
  assert.ok((await malformed.json()).error.includes('JSON'));

  const unknownApi = await fetch(`${base}/api/not-exist`);
  assert.equal(unknownApi.status, 404);
  assert.equal((await unknownApi.json()).error, '接口不存在');

  const crossSite = await fetch(`${base}/api/preferences`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    body: JSON.stringify({ keywords: ['x'] }),
  });
  assert.equal(crossSite.status, 403);
  assert.equal((await crossSite.json()).error, '拒绝跨站请求');
});

test('platform login confirmation requires an open login window', async () => {
  const response = await fetch(`${base}/api/platforms/boss/login/confirm`, { method: 'POST' });
  assert.equal(response.status, 400);
  assert.ok((await response.json()).error.includes('登录窗口'));
});

test('task endpoints are rejected while a login window is pending', async () => {
  runtime.browserManager.loginWindows.set('boss', {
    platformId: 'boss',
    process: { pid: 0, exitCode: null, signalCode: null },
  });
  try {
    const response = await fetch(`${base}/api/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 409);
    assert.ok((await response.json()).error.includes('登录确认'));
  } finally {
    runtime.browserManager.loginWindows.delete('boss');
  }
});
