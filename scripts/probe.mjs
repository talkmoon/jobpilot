// 开发辅助：抓取一个页面并保存 HTML，用于核对招聘平台的选择器。
// 用法: node scripts/probe.mjs <url> <out-file> [--headed] [--wait-ms=8000]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [url, outFile] = process.argv.slice(2);
const headed = process.argv.includes('--headed');
const waitArg = process.argv.find((a) => a.startsWith('--wait-ms='));
const waitMs = waitArg ? Number(waitArg.split('=')[1]) : 6000;
if (!url || !outFile) {
  console.error('usage: node scripts/probe.mjs <url> <out-file> [--headed] [--wait-ms=8000]');
  process.exit(1);
}
const browser = await chromium.launch({
  channel: process.env.JOBPILOT_CHANNEL || 'chrome',
  headless: !headed,
  args: ['--disable-blink-features=AutomationControlled'],
});
const context = await browser.newContext({
  locale: 'zh-CN',
  timezoneId: 'Asia/Shanghai',
  viewport: { width: 1440, height: 900 },
  userAgent: process.env.JOBPILOT_UA || undefined,
});
const page = await context.newPage();
try {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(waitMs);
  console.log('status:', response?.status());
  console.log('title:', await page.title());
  console.log('url:', page.url());
  const html = await page.content();
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html, 'utf8');
  console.log('saved:', outFile, 'bytes:', html.length);
} catch (error) {
  console.error('probe failed:', error.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
