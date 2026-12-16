import { NeedsAttentionError } from '../errors.js';
import {
  BaseAdapter,
  CHAT_INPUT_SELECTORS,
  extractJobLinks,
  findVisible,
  inferMetaFromLines,
} from './base.js';
import { PLATFORM_META } from './meta.js';
import { cityCode } from './cities.js';

export class BossAdapter extends BaseAdapter {
  constructor() {
    super(PLATFORM_META.boss);
    this.searchReadySelectors = ['.job-card-wrapper', '.job-card-wrap', '.job-list-box', 'a[href*="/job_detail/"]'];
    this.applyButtonSelectors = [
      '.btn-startchat',
      'a.btn-startchat',
      '.op-btn-chat',
      'button:has-text("立即沟通")',
      'a:has-text("立即沟通")',
    ];
    this.applyLabels = ['立即沟通', '立即申请', '申请职位', '投递简历'];
    this.alreadyTexts = ['继续沟通', '已沟通'];
    this.successTexts = ['发送成功', '已发送', '已送达', '沟通中', '继续沟通'];
  }

  searchUrl({ keyword, city, page = 1 }) {
    const params = new URLSearchParams();
    params.set('query', keyword);
    const code = cityCode('boss', city);
    if (code) params.set('city', code);
    params.set('page', String(page || 1));
    return `https://www.zhipin.com/web/geek/jobs?${params.toString()}`;
  }

  isSearchUrl(url) {
    const text = String(url || '');
    if (!/^https?:\/\/(?:[^/]+\.)?zhipin\.com\/web\/geek\/jobs?\/?(?:[?#]|$)/i.test(text)) {
      return false;
    }
    return !/[?&]_security_check=/i.test(text);
  }

  assertSearchPage(page) {
    if (!this.isSearchUrl(page.url())) {
      throw new NeedsAttentionError('BOSS直聘 没有进入职位搜索结果页，请完成安全验证后重试', {
        kind: 'verification',
      });
    }
  }

  async handleVerification(page, error, control) {
    await this.waitForVerificationClearance(page, control, {
      timeoutMs: 180000,
      readyCheck: (info) => this.isSearchUrl(info.url),
    });
  }

  canonicalJobUrl(url) {
    const match = String(url).match(/\/job_detail\/([^/?#]+)\.html/i);
    if (match) return `https://www.zhipin.com/job_detail/${match[1]}.html`;
    return super.canonicalJobUrl(url);
  }

  async extractJobs(page) {
    this.assertSearchPage(page);
    const rawCards = await page.evaluate(() => {
      const wrappers = [...document.querySelectorAll('.job-card-wrapper, .job-card-wrap')];
      const nodes = wrappers.length ? wrappers : [...document.querySelectorAll('.job-card-body')];
      return nodes
        .map((node) => {
          const link = node.querySelector('a[href*="/job_detail/"]');
          if (!link) return null;
          let url = '';
          try {
            url = new URL(link.getAttribute('href'), location.href).toString();
          } catch {
            return null;
          }
          if (!/\/job_detail\/[^/?#]+/i.test(url)) return null;
          const text = (element) => (element?.innerText || '').replace(/\s+/g, ' ').trim();
          const title =
            text(node.querySelector('.job-name')) ||
            text(node.querySelector('.job-title .name')) ||
            text(node.querySelector('.job-title')) ||
            text(link.querySelector('span')) ||
            link.getAttribute('title') ||
            '';
          const tags = [...node.querySelectorAll('.tag-list li')]
            .map((element) => text(element))
            .filter(Boolean);
          const rawText = node.innerText || '';
          return {
            url,
            title,
            company: text(node.querySelector('.company-name')) || text(node.querySelector('.company-name a')),
            salary: text(node.querySelector('.salary')),
            city: text(node.querySelector('.job-area')) || text(node.querySelector('.job-area-wrapper')),
            tags,
            recruiter: text(node.querySelector('.info-public')),
            lines: rawText
              .split('\n')
              .map((line) => line.replace(/\s+/g, ' ').trim())
              .filter(Boolean)
              .slice(0, 40),
            cardText: rawText.replace(/\s+/g, ' ').trim().slice(0, 3200),
          };
        })
        .filter(Boolean);
    });

    let rawList;
    if (!rawCards.length) {
      const fallback = await extractJobLinks(page, {
        hrefPattern: '/job_detail/[^/?#]+',
        cardSelectors: ['.job-card-wrapper', '.job-card-wrap', '.job-card-body', '[class*="job-card"]', 'li', 'article'],
        titleSelectors: ['.job-name', '.job-title .name', '.job-title', 'h3'],
        maxItems: 60,
      });
      rawList = fallback.map((raw) => {
        const inferred = inferMetaFromLines(raw.lines);
        const cityLine =
          raw.lines.find((line) => /^[\u4e00-\u9fa5]{2,8}(?:[·\-—][\u4e00-\u9fa5]{2,10})?$/.test(line) && !/不限|经验|学历/.test(line)) || '';
        return {
          ...raw,
          company: '',
          city: cityLine,
          experience: inferred.experience,
          degree: inferred.degree,
          salary: inferred.salary,
          tags: [],
          recruiter: '',
        };
      });
    } else {
      rawList = rawCards.map((raw) => {
        const inferred = inferMetaFromLines(raw.lines);
        return {
          ...raw,
          salary: raw.salary || inferred.salary,
          experience: inferred.experience,
          degree: inferred.degree,
          description: raw.cardText,
        };
      });
    }
    this.assertSearchPage(page);
    return rawList;
  }

  async performApply(page, job, context) {
    await this.gotoJob(page, job);
    await this.assertUsable(page);
    await this.assertNoLoginBarrier(page);
    if (await this.isAlreadyApplied(page)) {
      return { status: 'already', message: '页面显示已沟通过，未重复发起' };
    }
    const button = await this.findApplyButton(page);
    if (!button) {
      throw new NeedsAttentionError('未找到「立即沟通」按钮，可能是平台改版或该职位暂不支持', { kind: 'job' });
    }
    const popupPromise = page
      .context()
      .waitForEvent('page', { timeout: 2500 })
      .catch(() => null);
    await button.click();
    const popup = await popupPromise;
    const activePage = popup || page;
    if (popup) {
      await activePage.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      await activePage.waitForTimeout(1800);
    } else {
      await page.waitForTimeout(2500);
    }
    await this.assertUsable(activePage);
    await this.assertNoLoginBarrier(activePage);

    let greetingSent = false;
    const input = await findVisible(activePage, CHAT_INPUT_SELECTORS);
    if (input) {
      const result = await this.sendGreeting(activePage, context.greeting, context);
      greetingSent = result.sent;
    }
    const info = await activePage
      .evaluate(() => ({
        url: location.href,
        text: (document.body?.innerText || '').slice(0, 4000),
      }))
      .catch(() => ({ url: '', text: '' }));
    const chatLike =
      Boolean(popup) ||
      /\/(?:chat|im)(?:\/|$|\?)/i.test(info.url) ||
      /发送|输入消息|聊天|沟通中|继续沟通/.test(info.text);
    const hasSentMarker = /已发送|发送成功|已送达/.test(info.text);
    if (!input && !chatLike && !hasSentMarker) {
      throw new NeedsAttentionError('已点击「立即沟通」，但未检测到沟通窗口，请在浏览器中手动确认', {
        kind: 'job',
      });
    }
    return {
      status: 'applied',
      message: greetingSent
        ? '已发起沟通并发送招呼语'
        : chatLike
          ? '已发起沟通（未检测到招呼语输入框）'
          : '已发起沟通',
      greetingSent,
    };
  }
}
