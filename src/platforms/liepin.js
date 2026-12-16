import {
  BaseAdapter,
  extractJobLinks,
  inferMetaFromLines,
} from './base.js';
import { PLATFORM_META } from './meta.js';
import { cityCode } from './cities.js';

export class LiepinAdapter extends BaseAdapter {
  constructor() {
    super(PLATFORM_META.liepin);
    this.searchReadySelectors = ['.jobCardPcContainer', '.job-list-box'];
    this.applyButtonSelectors = [
      'button:has-text("申请职位")',
      'a:has-text("申请职位")',
      'button:has-text("立即申请")',
      'a:has-text("立即申请")',
      '.apply-btn',
    ];
    this.applyLabels = ['申请职位', '立即申请', '投递简历', '立即投递', '我要投递', '投递', '应聘'];
    this.alreadyTexts = ['已申请职位', '已申请', '已投递'];
    this.successTexts = ['投递成功', '申请成功', '简历已投递', '已申请职位', '已申请', '已投递'];
  }

  searchUrl({ keyword, city, page = 1 }) {
    const params = new URLSearchParams();
    params.set('key', keyword);
    const code = cityCode('liepin', city);
    if (code) params.set('dq', code);
    if (Number(page) > 1) params.set('currentPage', String(Number(page) - 1));
    return `https://www.liepin.com/zhaopin/?${params.toString()}`;
  }

  extractExternalId(url) {
    const match = String(url).match(/liepin\.com\/(job|a)\/([A-Za-z0-9]+)\.shtml/i);
    if (match) return `${match[1]}-${match[2]}`;
    return super.extractExternalId(url);
  }

  canonicalJobUrl(url) {
    try {
      const parsed = new URL(url);
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return super.canonicalJobUrl(url);
    }
  }

  async extractJobs(page) {
    const rawCards = await page.evaluate(() => {
      const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
      return [...document.querySelectorAll('.jobCardPcContainer')]
        .map((card) => {
          const link =
            card.querySelector('a[data-nick="job-detail-job-info"]') ||
            card.querySelector('a[href*="/job/"]') ||
            card.querySelector('a[href*="/a/"]');
          if (!link) return null;
          let url = '';
          try {
            url = new URL(link.getAttribute('href'), location.href).toString();
          } catch {
            return null;
          }
          const titleBox = card.querySelector('.jobTitleBox');
          const titleDiv = titleBox?.querySelector('div[title]') || titleBox?.querySelector('div');
          const title = clean(titleDiv?.textContent) || clean(titleDiv?.getAttribute('title')) || clean(link.getAttribute('title'));
          const cityText = clean(titleBox?.querySelector('div:nth-child(2)')?.innerText || '')
            .replace(/[【】\[\]]/g, '')
            .trim();
          const rawText = card.innerText || '';
          const tags = [...card.querySelectorAll('.jobTag, .tag, [class*="tag"]')]
            .map((element) => clean(element.textContent))
            .filter((tag) => tag && tag.length <= 20)
            .slice(0, 10);
          return {
            url,
            title,
            company: clean(card.querySelector('.companyName')?.textContent),
            city: cityText,
            recruiter: clean(card.querySelector('.recruiterName')?.textContent),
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

    if (!rawCards.length) {
      const fallback = await extractJobLinks(page, {
        hrefPattern: 'liepin\\.com/(?:job|a)/',
        cardSelectors: ['.jobCardPcContainer', '.job-list-box li', 'li', 'article'],
        titleSelectors: ['.jobTitleBox > div:first-child', '.jobTitleBox', 'h3'],
        maxItems: 60,
      });
      return fallback.map((raw) => {
        const inferred = inferMetaFromLines(raw.lines);
        return { ...raw, ...inferred };
      });
    }

    return rawCards.map((raw) => {
      const inferred = inferMetaFromLines(raw.lines);
      return {
        ...raw,
        salary: inferred.salary,
        experience: inferred.experience,
        degree: inferred.degree,
        description: raw.cardText,
      };
    });
  }
}
