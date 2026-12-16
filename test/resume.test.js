import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractResumeText,
  isSupportedResume,
  normalizeResumeText,
} from '../src/resume.js';

const fixtureDir = path.join(process.cwd(), 'test', 'fixtures');

test('extractResumeText reads UTF-8 text and markdown resumes', async () => {
  const text = await extractResumeText(Buffer.from('张三\n前端开发工程师\n5年经验', 'utf8'), 'resume.txt');
  assert.ok(text.includes('张三'));
  assert.ok(text.includes('5年经验'));
  const markdown = await extractResumeText(Buffer.from('# 张三\n\n- React', 'utf8'), 'resume.md');
  assert.equal(markdown, '# 张三\n\n- React');
});

test('extractResumeText reads DOCX resumes', async () => {
  const buffer = fs.readFileSync(path.join(fixtureDir, 'sample-resume.docx'));
  const text = await extractResumeText(buffer, 'sample-resume.docx');
  assert.ok(text.includes('张三 前端开发工程师'));
  assert.ok(text.includes('React、TypeScript、Vue'));
});

test('extractResumeText falls back to GBK for non-UTF-8 text', async () => {
  const gbk = Buffer.from([0xc4, 0xe3, 0xba, 0xc3]);
  const text = await extractResumeText(gbk, 'resume.txt');
  assert.equal(text, '你好');
});

test('extractResumeText rejects unsupported and empty files', async () => {
  assert.equal(isSupportedResume('resume.pdf'), true);
  assert.equal(isSupportedResume('resume.docx'), true);
  assert.equal(isSupportedResume('resume.doc'), false);
  await assert.rejects(() => extractResumeText(Buffer.from('x'), 'resume.doc'), /仅支持/);
  await assert.rejects(() => extractResumeText(Buffer.alloc(0), 'resume.txt'), /空/);
});

test('normalizeResumeText collapses excessive blank lines', () => {
  assert.equal(normalizeResumeText('第一行\r\n\r\n\r\n第二行  '), '第一行\n\n第二行');
});
