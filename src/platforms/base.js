import { NeedsAttentionError, NeedsLoginError } from '../errors.js';
import { findSalaryText } from '../matcher.js';
import { cleanLine, cleanText, escapeRegExp, hashText, nowIso, splitList } from '../utils.js';

const VERIFY_URL_PATTERN = /(?:verify|captcha|security[-_]?check|antispider|passport\/zp\/verify)/i;
const VERIFY_TITLE_PATTERN =
  /安全验证|人机验证|滑动验证|访问验证|安全中心|验证中心|Security Verification|Just a moment/i;
const VERIFY_TEXT_PATTERN =
  /请完成(?:安全)?验证|请按住滑块|拖动到最右边|访问验证|滑动验证|人机验证|安全验证|安全中心|验证中心|访问异常|操作过于频繁|请求过于频繁|Security Verification/i;
const LOGIN_URL_PATTERN = /(?:\/login|\/signin|\/sign-in|\/passport(?:\/|$)|\/auth(?:\/|$))/i;

function isVerificationInfo(info) {
  return Boolean(
    info &&
      (VERIFY_URL_PATTERN.test(info.url) ||
        VERIFY_TITLE_PATTERN.test(info.title) ||
        VERIFY_TEXT_PATTERN.test(info.text)),
  );
}

const DIALOG_SELECTOR = [
  '[role="dialog"]',
  '.ant-modal',
  '.ant-modal-wrap',
  '.el-dialog',
  '.el-message-box',
  '.weui-desktop-dialog',
  '.modal',
  '[class*="dialog"]',
  '[class*="modal"]',
].join(', ');

export const CHAT_INPUT_SELECTORS = [
  'textarea',
  '[contenteditable="true"]',
  '.chat-input',
  '#chat-input',
  '[class*="chat"] input[type="text"]',
  '[class*="message"] textarea',
];

export async function findVisible(scope, selectors, { max = 6 } = {}) {
  for (const selector of selectors) {
    let locator;
    try {
      locator = scope.locator(selector);
    } catch {
      continue;
    }
    let count = 0;
    try {
      count = await locator.count();
    } catch {
      continue;
    }
    for (let index = 0; index < Math.min(count, max); index += 1) {
      const candidate = locator.nth(index);
      if (await candidate.isVisible().catch(() => false)) return candidate;
    }
  }
  return null;
}

export async function findClickableByText(scope, labels, { max = 6 } = {}) {
  const cleanLabels = labels.filter(Boolean);
  if (!cleanLabels.length) return null;
  const textPattern = new RegExp(`^\\s*(?:${cleanLabels.map(escapeRegExp).join('|')})\\s*$`);
  const groupSelectors = [
    () => scope.getByRole('button', { name: textPattern }),
    () => scope.getByRole('link', { name: textPattern }),
    () => scope.locator('button, a, [role="button"], [class*="btn"]').filter({ hasText: textPattern }),
  ];
  for (const build of groupSelectors) {
    try {
      const group = build();
      const count = await group.count();
      for (let index = 0; index < Math.min(count, max); index += 1) {
        const candidate = group.nth(index);
        if (await candidate.isVisible().catch(() => false)) return candidate;
      }
    } catch {
      // 继续尝试下一组选择器。
    }
  }
  for (const label of cleanLabels) {
    try {
      const group = scope.getByText(label, { exact: true });
      const count = await group.count();
      for (let index = 0; index < Math.min(count, max); index += 1) {
        const candidate = group.nth(index);
        if (await candidate.isVisible().catch(() => false)) return candidate;
      }
    } catch {
      // 继续尝试下一个文案。
    }
  }
  return null;
}

export async function extractJobLinks(page, options) {
  return page.evaluate(
    ({ hrefPattern, cardSelectors, titleSelectors, maxItems }) => {
      const pattern = new RegExp(hrefPattern, 'i');
      const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      const seen = new Set();
      const results = [];
      for (const anchor of Array.from(document.querySelectorAll('a[href]'))) {
        if (results.length >= maxItems) break;
        let url;
        try {
          url = new URL(anchor.getAttribute('href'), location.href).toString();
        } catch {
          continue;
        }
        if (!pattern.test(url)) continue;
        const key = url.split('#')[0];
        if (seen.has(key)) continue;
        seen.add(key);
        let card = null;
        for (const selector of cardSelectors) {
          try {
            card = anchor.closest(selector);
          } catch {
            card = null;
          }
          if (card) break;
        }
        if (!card) {
          let node = anchor;
          for (let depth = 0; depth < 5 && node.parentElement; depth += 1) node = node.parentElement;
          card = node;
        }
        const rawText = card.innerText || '';
        const cardText = clean(rawText).slice(0, 3200);
        const lines = rawText
          .split('\n')
          .map(clean)
          .filter(Boolean)
          .slice(0, 40);
        let title = '';
        for (const selector of titleSelectors) {
          try {
            const element = card.querySelector(selector);
            if (element) {
              title = clean(element.getAttribute('title') || element.textContent);
              if (title) break;
            }
          } catch {
            // 忽略无效选择器。
          }
        }
        if (!title) {
          title = clean(anchor.getAttribute('title') || anchor.getAttribute('aria-label') || anchor.innerText || '');
        }
        if (title.length > 120) title = title.slice(0, 120);
        if (!title && lines.length) title = lines[0];
        results.push({
          url,
          title,
          anchorText: clean(anchor.innerText || '').slice(0, 160),
          cardText,
          lines,
          description: cardText,
        });
      }
      return results;
    },
    {
      hrefPattern: options.hrefPattern,
      cardSelectors: options.cardSelectors || [],
      titleSelectors: options.titleSelectors || [],
      maxItems: options.maxItems || 60,
    },
  );
}

export function salaryFromText(lines) {
  const text = Array.isArray(lines) ? lines.join('\n') : String(lines || '');
  return findSalaryText(text);
}

export function inferMetaFromLines(lines) {
  const list = Array.isArray(lines) ? lines : String(lines || '').split(/\n+/);
  let salary = '';
  let experience = '';
  let degree = '';
  for (const line of list) {
    const cleaned = cleanLine(line);
    if (!cleaned) continue;
    if (!salary) {
      const found = findSalaryText(cleaned);
      if (found) salary = found;
    }
    if (!experience && /^(?:\d+(?:\.\d+)?(?:\s*[-~–—至]\s*\d+(?:\.\d+)?)?\s*年(?:以上|以下)?|应届生?|在校生?|实习生?|经验不限|无经验)$/.test(cleaned)) {
      experience = cleaned;
    }
    if (!degree && /^(?:统招)?(?:本科|硕士|博士|大专|中专|高中|学历不限|初中|MBA|EMBA)(?:及以上)?$/.test(cleaned)) {
      degree = cleaned;
    }
  }
  return { salary, experience, degree };
}

export class BaseAdapter {
  constructor(meta) {
    this.meta = meta;
    this.id = meta.id;
    this.name = meta.name;
    this.brand = meta.brand;
    this.searchReadySelectors = [];
    this.applyButtonSelectors = [];
    this.applyLabels = ['立即沟通', '立即申请', '申请职位', '投递简历', '立即投递', '我要投递', '投递', '应聘'];
    this.confirmLabels = ['确认投递', '确认申请', '确定投递', '提交申请', '确认', '确定', '提交', '立即投递', '投递简历'];
    this.alreadyTexts = ['已投递', '已申请职位', '已申请', '继续沟通', '已沟通'];
    this.successTexts = ['投递成功', '申请成功', '已投递', '已申请职位', '已申请', '已发送', '沟通中', '继续沟通'];
  }

  extractExternalId(url) {
    const text = String(url || '');
    const query = text.match(/[?&](?:jobId|job_id|jid|positionId)=([^&#]+)/i);
    if (query) return query[1];
    const pathMatch = text.match(/\/(?:job_detail|jobdetail|job)\/([A-Za-z0-9_~.-]+?)(?:\.s?html?|\/)?(?:[?#]|$)/i);
    if (pathMatch) return pathMatch[1];
    return hashText(text);
  }

  canonicalJobUrl(url) {
    if (!url) return '';
    try {
      const parsed = new URL(url);
      parsed.hash = '';
      for (const key of [...parsed.searchParams.keys()]) {
        if (/^(?:utm_|from|source|ref|track|traceId|sfrom|d_sfrom|pgRef)/i.test(key)) {
          parsed.searchParams.delete(key);
        }
      }
      return parsed.toString();
    } catch {
      return String(url);
    }
  }

  toJob(raw, keyword, extras = {}) {
    if (!raw) return null;
    const title = cleanLine(raw.title);
    if (!title) return null;
    const rawUrl = cleanLine(raw.url || '');
    const url = rawUrl ? this.canonicalJobUrl(rawUrl) : '';
    const externalId = raw.externalId
      ? String(raw.externalId)
      : url
        ? this.extractExternalId(url)
        : hashText(`${title}|${raw.company || ''}|${raw.salary || ''}`);
    const lines = Array.isArray(raw.lines) ? raw.lines : [];
    const inferred = inferMetaFromLines(lines);
    return {
      id: `${this.id}:${externalId}`,
      platform: this.id,
      externalId,
      url,
      title: title.slice(0, 200),
      company: cleanLine(raw.company).slice(0, 160),
      salary: cleanLine(raw.salary || inferred.salary || salaryFromText(lines)).slice(0, 80),
      city: cleanLine(raw.city).slice(0, 80),
      experience: cleanLine(raw.experience || inferred.experience).slice(0, 80),
      degree: cleanLine(raw.degree || inferred.degree).slice(0, 80),
      tags: splitList(raw.tags).slice(0, 20),
      description: cleanText(raw.description || raw.cardText || '').slice(0, 4000),
      recruiter: cleanLine(raw.recruiter).slice(0, 120),
      sourceKeyword: cleanLine(keyword).slice(0, 80),
      sourceUrl: cleanLine(extras.sourceUrl || raw.sourceUrl || '').slice(0, 1500),
      discoveredAt: nowIso(),
      lastSeenAt: nowIso(),
      status: 'new',
    };
  }

  async getPageInfo(page, attempts = 3) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        return await page.evaluate(() => ({
          url: location.href,
          title: document.title,
          text: (document.body?.innerText || '').slice(0, 50000),
        }));
      } catch (error) {
        lastError = error;
        if (page.isClosed()) break;
        await page.waitForTimeout(350).catch(() => {});
      }
    }
    throw new NeedsAttentionError(
      `页面不可用：${(lastError?.message || '页面访问失败').slice(0, 120)}`,
      { kind: 'site' },
    );
  }

  isVerificationInfo(info) {
    return isVerificationInfo(info);
  }

  async assertUsable(page) {
    const info = await this.getPageInfo(page);
    if (this.isVerificationInfo(info)) {
      throw new NeedsAttentionError(
        `${this.name} 触发了安全验证，请到「平台账号」中处理浏览器验证后重试`,
        { kind: 'verification' },
      );
    }
    if (LOGIN_URL_PATTERN.test(info.url) && /登录|注册|密码|验证码|扫码/.test(info.text)) {
      throw new NeedsLoginError(`需要登录 ${this.name} 后才能继续，请先在「平台账号」完成登录`);
    }
    return info;
  }

  async handleVerification(page, error, control) {
    throw error;
  }

  async waitForVerificationClearance(page, control = {}, options = {}) {
    const timeoutMs = options.timeoutMs ?? 180000;
    const readyCheck = options.readyCheck || null;
    if (control?.visible === false) {
      throw new NeedsAttentionError(
        `${this.name} 要求安全验证，但当前浏览器窗口未显示。请在「系统设置」中开启「运行时显示浏览器」后重试`,
        { kind: 'verification' },
      );
    }
    const seconds = Math.round(timeoutMs / 1000);
    control?.log?.(
      `${this.name} 需要你在浏览器窗口中完成安全验证或恢复页面；任务会等待，完成后自动继续（最长等待 ${seconds} 秒）`,
    );
    await page.bringToFront().catch(() => {});
    const startedAt = Date.now();
    let lastReminderAt = startedAt;
    let clearSince = null;
    while (Date.now() - startedAt < timeoutMs) {
      control?.throwIfCancelled?.();
      if (page.isClosed()) {
        throw new NeedsAttentionError(`${this.name} 浏览器页面已关闭，请重新打开后重试`, {
          kind: 'verification',
        });
      }
      await page.waitForTimeout(1000);
      let info;
      try {
        info = await this.getPageInfo(page, 1);
      } catch {
        clearSince = null;
        continue;
      }
      const blocked =
        this.isVerificationInfo(info) || (readyCheck ? !readyCheck(info, page) : false);
      if (blocked) {
        clearSince = null;
      } else {
        if (clearSince === null) clearSince = Date.now();
        if (Date.now() - clearSince >= 1000) {
          control?.log?.(`${this.name} 页面已恢复，继续执行`);
          return;
        }
      }
      if (Date.now() - lastReminderAt >= 30000) {
        lastReminderAt = Date.now();
        control?.log?.(`${this.name} 仍在等待安全验证，请在浏览器窗口中完成验证…`);
        await page.bringToFront().catch(() => {});
      }
    }
    throw new NeedsAttentionError(
      `等待 ${this.name} 安全验证超时，请在浏览器中完成验证后重试`,
      { kind: 'verification' },
    );
  }

  async hasBlockingLoginPrompt(page) {
    let result;
    try {
      result = await page.evaluate((dialogSelector) => {
        const isVisible = (element) => {
          if (!element) return false;
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            style.opacity !== '0' &&
            rect.width > 1 &&
            rect.height > 1
          );
        };
        const text = document.body?.innerText || '';
        const dialogHasLogin = [...document.querySelectorAll(dialogSelector)].some((element) => {
          if (!isVisible(element)) return false;
          const dialogText = element.innerText || '';
          return (
            /登录|注册|扫码|验证码/.test(dialogText) &&
            /扫码登录|密码登录|验证码登录|手机号登录|登录\/注册|立即登录/.test(dialogText)
          );
        });
        const cardSelector =
          '.jobCardPcContainer, .joblist-item-job, .joblist-item-job-wrapper, .job-card-wrapper, .joblist-box__item, [class*="jobCard"], [class*="job-card"], [class*="joblist-item"], [class*="joblist-box__item"]';
        return {
          url: location.href,
          text: text.slice(0, 12000),
          dialogHasLogin,
          hasJobCards: Boolean(document.querySelector(cardSelector)),
        };
      }, DIALOG_SELECTOR);
    } catch {
      return false;
    }
    if (LOGIN_URL_PATTERN.test(result.url) && /登录|注册|密码|验证码|扫码/.test(result.text)) {
      return true;
    }
    if (/请先登录|请登录后|登录后(?:查看|投递|申请|沟通|继续|可见)|当前未登录/.test(result.text)) {
      return true;
    }
    if (result.dialogHasLogin) return true;
    const loginMarkers = /登录\/注册|扫码登录|密码登录|验证码登录|手机号登录|获取验证码/.test(result.text);
    const hasAction = /立即沟通|申请职位|立即申请|投递简历|立即投递|继续沟通|已投递|已申请/.test(result.text);
    if (loginMarkers && !hasAction && !result.hasJobCards && result.text.length < 8000) {
      return true;
    }
    return false;
  }

  async assertNoLoginBarrier(page) {
    if (await this.hasBlockingLoginPrompt(page)) {
      throw new NeedsLoginError(`需要登录 ${this.name} 后才能继续，请先在「平台账号」完成登录`);
    }
  }

  async waitForSearchReady(page) {
    if (this.searchReadySelectors?.length) {
      try {
        await page.waitForSelector(this.searchReadySelectors.join(', '), { timeout: 12000 });
      } catch {
        // 有些平台可能改版或没有结果，交给后面的提取和可用性检查处理。
      }
    }
    await page.waitForTimeout(1200);
  }

  async collect(page, { keyword, city, page: pageNumber }, control = {}) {
    const url = this.searchUrl({ keyword, city, page: pageNumber });
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (error) {
      throw new NeedsAttentionError(`打开 ${this.name} 搜索页失败：${error.message.slice(0, 120)}`, {
        kind: 'site',
      });
    }
    await page.waitForTimeout(1800);
    let verificationRounds = 0;
    let transientRounds = 0;
    for (let round = 0; round < 8; round += 1) {
      control?.throwIfCancelled?.();
      try {
        await this.assertUsable(page);
        await this.waitForSearchReady(page);
        await this.assertUsable(page);
        const raws = await this.extractJobs(page, { keyword, city });
        if (!raws?.length) await this.assertNoLoginBarrier(page);
        return (raws || [])
          .map((raw) => this.toJob(raw, keyword, { sourceUrl: url }))
          .filter(Boolean);
      } catch (error) {
        if (error?.kind === 'verification' && verificationRounds < 3) {
          verificationRounds += 1;
          await this.handleVerification(page, error, control);
          continue;
        }
        if (error?.kind === 'site' && transientRounds < 3 && !page.isClosed()) {
          transientRounds += 1;
          await page.waitForTimeout(1000).catch(() => {});
          continue;
        }
        throw error;
      }
    }
    throw new NeedsAttentionError(`${this.name} 搜索页未能稳定加载，请稍后重试`, { kind: 'site' });
  }

  searchUrl() {
    throw new Error('适配器需要实现 searchUrl');
  }

  async extractJobs() {
    return [];
  }

  async apply(page, job, context) {
    try {
      return await this.performApply(page, job, context);
    } catch (error) {
      if (context?.takeScreenshot) {
        try {
          error.screenshot = await context.takeScreenshot(page, job);
        } catch {
          // 截图失败不影响原始错误。
        }
      }
      throw error;
    }
  }

  async performApply(page, job, context) {
    return this.applyCommon(page, job, context);
  }

  async gotoJob(page, job) {
    if (!job.url) {
      throw new NeedsAttentionError('该职位缺少可访问的详情链接', { kind: 'job' });
    }
    try {
      await page.goto(job.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch {
      throw new NeedsAttentionError('打开职位详情页失败，请稍后重试', { kind: 'site' });
    }
    await page.waitForTimeout(1400);
  }

  async findApplyButton(page) {
    const target = await findVisible(page, this.applyButtonSelectors || []);
    if (target) return target;
    return findClickableByText(page, this.applyLabels);
  }

  async isAlreadyApplied(page) {
    const body = await page.locator('body').innerText({ timeout: 2500 }).catch(() => '');
    return this.alreadyTexts.some((text) => body.includes(text));
  }

  async waitForSuccess(page, timeout = 7000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const body = await page.locator('body').innerText({ timeout: 1500 }).catch(() => '');
      if (this.successTexts.some((text) => body.includes(text))) return true;
      if (this.successSelectors?.length) {
        const marker = await findVisible(page, this.successSelectors);
        if (marker) return true;
      }
      await page.waitForTimeout(350);
    }
    return false;
  }

  async resolveDialogs(page, context) {
    for (let round = 0; round < 5; round += 1) {
      let acted = false;
      let dialogs;
      try {
        dialogs = page.locator(DIALOG_SELECTOR);
      } catch {
        break;
      }
      const count = await dialogs.count().catch(() => 0);
      for (let index = 0; index < Math.min(count, 10); index += 1) {
        const dialog = dialogs.nth(index);
        if (!(await dialog.isVisible().catch(() => false))) continue;
        const dialogText = await dialog.innerText().catch(() => '');
        if (/扫码登录|登录后(?:投递|查看|申请|沟通|继续)|请先登录|请登录|验证码登录|密码登录/.test(dialogText)) {
          throw new NeedsLoginError(`需要登录 ${this.name} 后才能投递，请先在「平台账号」完成登录`);
        }
        if (context?.prefs?.autoUploadResume && context.resumePath) {
          const fileInput = dialog.locator('input[type="file"]').first();
          if (await fileInput.isVisible().catch(() => false)) {
            const hasFile = await fileInput
              .evaluate((element) => Boolean(element.files?.length))
              .catch(() => false);
            if (!hasFile) {
              await fileInput.setInputFiles(context.resumePath).catch(() => {});
              acted = true;
              await page.waitForTimeout(500);
            }
          }
        }
        const radios = dialog.locator('input[type="radio"]');
        const radioCount = Math.min(await radios.count().catch(() => 0), 6);
        if (radioCount > 0) {
          let hasChecked = false;
          for (let radioIndex = 0; radioIndex < radioCount; radioIndex += 1) {
            if (await radios.nth(radioIndex).isChecked().catch(() => false)) {
              hasChecked = true;
              break;
            }
          }
          if (!hasChecked) {
            let picked = false;
            for (let radioIndex = 0; radioIndex < radioCount; radioIndex += 1) {
              const radio = radios.nth(radioIndex);
              if (await radio.isVisible().catch(() => false)) {
                await radio.click().catch(() => {});
                picked = true;
                break;
              }
            }
            if (!picked) {
              const label = await findVisible(dialog, ['label', '.ant-radio-wrapper', '.el-radio']);
              if (label) {
                await label.click().catch(() => {});
                picked = true;
              }
            }
            if (picked) {
              acted = true;
              await page.waitForTimeout(350);
            }
          }
        }
        const confirm = await findClickableByText(dialog, this.confirmLabels);
        if (confirm) {
          await confirm.click().catch(() => {});
          acted = true;
          await page.waitForTimeout(900);
        }
      }
      if (!acted) break;
      await page.waitForTimeout(700);
    }
  }

  async applyCommon(page, job, context) {
    await this.gotoJob(page, job);
    await this.assertUsable(page);
    await this.assertNoLoginBarrier(page);
    if (await this.isAlreadyApplied(page)) {
      return { status: 'already', message: '页面显示已投递或已沟通，未重复投递' };
    }
    const button = await this.findApplyButton(page);
    if (!button) {
      throw new NeedsAttentionError('未找到投递按钮，可能是平台改版或该职位需要手动处理', { kind: 'job' });
    }
    const popupPromise = page
      .context()
      .waitForEvent('page', { timeout: 1800 })
      .catch(() => null);
    await button.click();
    const popup = await popupPromise;
    let activePage = page;
    if (popup) {
      activePage = popup;
      await popup.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      await activePage.waitForTimeout(1200);
    } else {
      await page.waitForTimeout(1400);
    }
    await this.assertUsable(activePage);
    await this.assertNoLoginBarrier(activePage);
    await this.resolveDialogs(activePage, context);
    const success = await this.waitForSuccess(activePage);
    if (!success) {
      await this.assertUsable(activePage);
      await this.assertNoLoginBarrier(activePage);
      throw new NeedsAttentionError('点击投递后未能确认投递成功，请在浏览器中手动确认', { kind: 'job' });
    }
    return { status: 'applied', message: '投递成功' };
  }

  async sendGreeting(page, greeting, context) {
    const input =
      (await findVisible(page, CHAT_INPUT_SELECTORS)) ||
      (await findVisible(page, ['[contenteditable="true"]', 'textarea']));
    if (!input) return { sent: false };
    await input.click().catch(() => {});
    await input.fill(greeting).catch(async () => {
      await input.click().catch(() => {});
      await input.type(greeting, { delay: 10 }).catch(() => {});
    });
    await page.waitForTimeout(350);
    let sendButton = await findClickableByText(page, ['发送', '发送消息']);
    if (!sendButton) sendButton = await findVisible(page, ['button[class*="send"]', '[class*="send-btn"]']);
    if (sendButton) {
      await sendButton.click().catch(() => {});
    } else {
      await input.press('Enter').catch(() => {});
    }
    await page.waitForTimeout(1000);
    return { sent: true };
  }
}
