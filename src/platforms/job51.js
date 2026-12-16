import { NeedsAttentionError } from '../errors.js';
import {
  BaseAdapter,
  CHAT_INPUT_SELECTORS,
  findClickableByText,
  findVisible,
} from './base.js';
import { PLATFORM_META } from './meta.js';
import { cityCode } from './cities.js';

export class Job51Adapter extends BaseAdapter {
  constructor() {
    super(PLATFORM_META.job51);
    this.searchReadySelectors = ['.joblist-item-job-wrapper', '.joblist-item-job'];
    this.applyButtonSelectors = [];
    this.applyLabels = [];
    this.alreadyTexts = ['已投递'];
    this.successTexts = ['投递成功', '申请成功', '简历已投递', '已投递'];
  }

  searchUrl({ keyword, city, page = 1 }) {
    const params = new URLSearchParams();
    params.set('keyword', keyword);
    params.set('searchType', '2');
    const code = cityCode('job51', city);
    if (code) params.set('jobArea', code);
    if (Number(page) > 1) params.set('pageNum', String(page));
    return `https://we.51job.com/pc/search?${params.toString()}`;
  }

  extractExternalId(url) {
    const match = String(url).match(/jobs\.51job\.com\/(?:[^/]+\/)?(\d+)\.html/i);
    if (match) return match[1];
    return super.extractExternalId(url);
  }

  async extractJobs(page) {
    const rawCards = await page.evaluate(() => {
      const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      return [...document.querySelectorAll('.joblist-item-job-wrapper')]
        .map((wrapper) => {
          const dataNode = wrapper.querySelector('[sensorsname="JobShortExposure"][sensorsdata], [sensorsdata]');
          let data = {};
          if (dataNode) {
            try {
              data = JSON.parse(dataNode.getAttribute('sensorsdata') || '{}');
            } catch {
              data = {};
            }
          }
          if (!data.jobId) return null;
          const rawText = wrapper.innerText || '';
          const tags = [...wrapper.querySelectorAll('.tag')]
            .map((element) => clean(element.textContent))
            .filter(Boolean)
            .slice(0, 20);
          return {
            url: `https://jobs.51job.com/all/${data.jobId}.html`,
            externalId: String(data.jobId),
            title: clean(data.jobTitle) || clean(wrapper.querySelector('.jname')?.textContent),
            company: clean(wrapper.querySelector('.cname')?.textContent),
            salary: clean(data.jobSalary),
            city: clean(data.jobArea),
            experience: clean(data.jobYear),
            degree: clean(data.jobDegree),
            tags,
            lines: rawText
              .split('\n')
              .map((line) => clean(line))
              .filter(Boolean)
              .slice(0, 40),
            cardText: clean(rawText).slice(0, 3200),
          };
        })
        .filter(Boolean);
    });
    return rawCards.map((raw) => ({ ...raw, description: raw.cardText }));
  }

  async #findCard(page, externalId) {
    const cards = page.locator('.joblist-item-job-wrapper');
    const count = await cards.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const card = cards.nth(index);
      const id = await card
        .evaluate((element) => {
          const node = element.querySelector('[sensorsname="JobShortExposure"][sensorsdata], [sensorsdata]');
          if (!node) return '';
          try {
            return String(JSON.parse(node.getAttribute('sensorsdata') || '{}').jobId || '');
          } catch {
            return '';
          }
        })
        .catch(() => '');
      if (id && id === String(externalId)) return card;
    }
    return null;
  }

  async #waitForCardSuccess(page, card, timeout = 6000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const cardText = await card.innerText().catch(() => '');
      if (/已投递|已申请|投递成功|申请成功/.test(cardText)) return true;
      const toastText = await page
        .evaluate(() => {
          const nodes = [
            ...document.querySelectorAll('.el-message, .el-notification, [class*="toast"], [class*="message"]'),
          ];
          return nodes
            .filter((element) => {
              const style = getComputedStyle(element);
              return style.display !== 'none' && style.visibility !== 'hidden' && (element.innerText || '').trim();
            })
            .map((element) => element.innerText)
            .join(' ')
            .slice(0, 1200);
        })
        .catch(() => '');
      if (/投递成功|申请成功|已投递|简历已投递/.test(toastText)) return true;
      await page.waitForTimeout(350);
    }
    return false;
  }

  async #trySendGreeting(page, context, selectorScope = page) {
    const input = await findVisible(selectorScope, CHAT_INPUT_SELECTORS);
    if (!input) return { found: false, sent: false };
    const result = await this.sendGreeting(page, context.greeting, context);
    return { found: true, sent: result.sent };
  }

  async performApply(page, job, context) {
    const sourceUrl =
      job.sourceUrl ||
      this.searchUrl({
        keyword: job.sourceKeyword || job.title,
        city: job.city,
        page: 1,
      });
    try {
      await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch {
      throw new NeedsAttentionError('打开前程无忧搜索结果失败，请稍后重试', { kind: 'site' });
    }
    await page.waitForTimeout(1800);
    await this.assertUsable(page);
    await this.assertNoLoginBarrier(page);
    await this.waitForSearchReady(page);
    await this.assertUsable(page);
    const card = await this.#findCard(page, job.externalId);
    if (!card) {
      throw new NeedsAttentionError('当前搜索结果中找不到该职位，可能已下线或排名变化，请打开原职位手动处理', {
        kind: 'job',
      });
    }
    const cardText = await card.innerText().catch(() => '');
    if (/已投递|已申请/.test(cardText)) {
      return { status: 'already', message: '该职位显示已投递，未重复操作' };
    }

    const chatButton = await findClickableByText(card, ['去聊聊', '聊一聊', '立即沟通']);
    const applyButton = await findClickableByText(card, ['投递', '立即投递', '投递简历', '申请职位']);
    const button = applyButton || chatButton;
    if (!button) {
      throw new NeedsAttentionError('未找到该职位的投递或沟通按钮，可能已被平台下线', { kind: 'job' });
    }
    const isChat = !applyButton && Boolean(chatButton);
    const popupPromise = page
      .context()
      .waitForEvent('page', { timeout: 2200 })
      .catch(() => null);
    await button.click();
    const popup = await popupPromise;
    const activePage = popup || page;
    if (popup) {
      await activePage.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      await activePage.waitForTimeout(1500);
    } else {
      await page.waitForTimeout(1600);
    }
    await this.assertUsable(activePage);
    await this.assertNoLoginBarrier(activePage);

    if (isChat) {
      if (activePage === page) {
        const chat = await this.#trySendGreeting(activePage, context);
        if (chat.found) {
          return {
            status: 'applied',
            message: chat.sent ? '已发起沟通并发送招呼语' : '已发起沟通',
            greetingSent: chat.sent,
          };
        }
        const bodyText = await page.locator('body').innerText().catch(() => '');
        if (/已发送|发送成功|沟通中|继续沟通/.test(bodyText)) {
          return { status: 'applied', message: '已发起沟通', greetingSent: false };
        }
        throw new NeedsAttentionError('已点击「去聊聊」，但未检测到沟通窗口，请在浏览器中手动确认', {
          kind: 'job',
        });
      }
      const chat = await this.#trySendGreeting(activePage, context);
      const success = chat.found ? true : await this.waitForSuccess(activePage, 5000);
      if (chat.found || success) {
        return {
          status: 'applied',
          message: chat.sent ? '已发起沟通并发送招呼语' : success ? '已发起沟通' : '已发起沟通',
          greetingSent: chat.sent,
        };
      }
      await this.assertUsable(activePage);
      await this.assertNoLoginBarrier(activePage);
      throw new NeedsAttentionError('已打开沟通页面，但未能确认沟通已发起，请在浏览器中手动确认', {
        kind: 'job',
      });
    }

    if (activePage === page) {
      const earlySuccess = await this.#waitForCardSuccess(page, card, 500);
      if (earlySuccess) return { status: 'applied', message: '投递成功', greetingSent: false };
    }
    await this.resolveDialogs(activePage, context);
    if (activePage !== page) {
      const success = await this.waitForSuccess(activePage, 6000);
      if (success) return { status: 'applied', message: '投递成功', greetingSent: false };
      await this.assertUsable(activePage);
      await this.assertNoLoginBarrier(activePage);
      throw new NeedsAttentionError('已打开新页面，但未能确认投递成功，请在浏览器中手动确认', {
        kind: 'job',
      });
    }
    const success = await this.#waitForCardSuccess(page, card, 6000);
    if (!success) {
      await this.assertUsable(page);
      await this.assertNoLoginBarrier(page);
      throw new NeedsAttentionError('点击投递后未能确认投递成功，请在浏览器中手动确认', { kind: 'job' });
    }
    return { status: 'applied', message: '投递成功', greetingSent: false };
  }
}
