import { BaseAdapter, extractJobLinks, inferMetaFromLines } from './base.js';
import { PLATFORM_META } from './meta.js';
import { cityCode } from './cities.js';
import { cleanLine } from '../utils.js';

function enrichZhaopinRaw(raw) {
  const lines = Array.isArray(raw.lines) ? raw.lines : [];
  const allText = lines.join(' ');
  const inferred = inferMetaFromLines(lines);
  const infoLine =
    lines.find(
      (line) =>
        line.length <= 90 &&
        /(?:\d+(?:\.\d+)?(?:\s*[-~–—至]\s*\d+(?:\.\d+)?)?\s*年|经验不限|应届|在校|实习)/.test(line) &&
        /(?:本科|硕士|博士|大专|学历不限|统招)/.test(line),
    ) || '';
  let city = cleanLine(raw.city);
  if (!city && infoLine) {
    const candidate = cleanLine(infoLine)
      .split(/\s+/)
      .find((token) => /^[\u4e00-\u9fa5]{2,8}(?:[·\-—][\u4e00-\u9fa5]{2,10})?$/.test(token) && !/经验|不限/.test(token));
    if (candidate) city = candidate;
  }
  const experience =
    inferred.experience ||
    (allText.match(/\d+(?:\.\d+)?(?:\s*[-~–—至]\s*\d+(?:\.\d+)?)?\s*年(?:以上|以下)?|经验不限|应届生?|在校生?|实习生?/) || [''])[0].trim();
  const degree =
    inferred.degree || (allText.match(/(?:统招)?(?:本科|硕士|博士|大专|中专|高中|学历不限)(?:及以上)?/) || [''])[0].trim();
  let company = cleanLine(raw.company);
  if (!company) {
    company =
      lines.find(
        (line) =>
          line.length <= 50 &&
          line !== raw.title &&
          /(?:有限公司|股份有限公司|集团|工作室|研究院|事务所|银行|医院|学校|中心)/.test(line) &&
          !/招聘|经验|学历|本科|硕士|大专/.test(line),
      ) || '';
  }
  return {
    ...raw,
    salary: cleanLine(raw.salary) || inferred.salary,
    experience,
    degree,
    city,
    company,
    description: raw.description || raw.cardText || allText,
  };
}

export class ZhaopinAdapter extends BaseAdapter {
  constructor() {
    super(PLATFORM_META.zhaopin);
    this.searchReadySelectors = [
      '.joblist-box__item',
      '[class*="joblist-box__item"]',
      'a[href*="/jobdetail/"]',
      'a[href*="/jobs/"]',
    ];
    this.applyButtonSelectors = [
      'button:has-text("投递")',
      'a:has-text("投递")',
      'button:has-text("立即申请")',
      'a:has-text("立即申请")',
      'button:has-text("立即投递")',
      'a:has-text("立即投递")',
      '.item__btn',
    ];
    this.applyLabels = ['立即申请', '申请职位', '投递简历', '立即投递', '我要投递', '投递', '应聘'];
    this.alreadyTexts = ['已投递', '已申请职位', '已申请', '继续沟通', '已沟通'];
    this.successTexts = ['投递成功', '申请成功', '简历已投递', '已投递', '已申请职位', '已申请', '沟通中'];
  }

  searchUrl({ keyword, city, page = 1 }) {
    const params = new URLSearchParams();
    params.set('kw', keyword);
    const code = cityCode('zhaopin', city);
    if (code) params.set('jl', code);
    if (Number(page) > 1) params.set('p', String(page));
    return `https://sou.zhaopin.com/?${params.toString()}`;
  }

  extractExternalId(url) {
    const text = String(url);
    const detail = text.match(/\/jobdetail\/([A-Za-z0-9~_.-]+?)(?:\.s?html?)?(?:[?#]|$)/i);
    if (detail) return detail[1];
    const old = text.match(/jobs\.zhaopin\.com\/([A-Za-z0-9~_.-]+?)\.s?html?/i);
    if (old) return old[1];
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
      const nodes = [...document.querySelectorAll('.joblist-box__item')];
      const candidates = nodes.length ? nodes : [...document.querySelectorAll('[class*="joblist-box__item"]')];
      const seenCards = new Set();
      return candidates
        .map((node) => {
          if (seenCards.has(node)) return null;
          seenCards.add(node);
          const anchor = [...node.querySelectorAll('a[href]')].find((element) => {
            const href = element.getAttribute('href') || '';
            return /jobdetail|\/jobs?\//i.test(href) || /zhaopin\.com\/job/i.test(href);
          });
          if (!anchor) return null;
          let url = '';
          try {
            url = new URL(anchor.getAttribute('href'), location.href).toString();
          } catch {
            return null;
          }
          const title =
            clean(node.querySelector('.item__title--name')?.textContent) ||
            clean(node.querySelector('.item__title a')?.textContent) ||
            clean(node.querySelector('.item__title')?.textContent) ||
            clean(node.querySelector('[class*="title"] a')?.textContent) ||
            clean(anchor.getAttribute('title') || anchor.textContent);
          const salary = clean(node.querySelector('.item__salary')?.textContent || node.querySelector('[class*="salary"]')?.textContent);
          const company = clean(
            node.querySelector('.item__company')?.textContent ||
              node.querySelector('.company-name')?.textContent ||
              node.querySelector('[class*="company-name"]')?.textContent ||
              '',
          );
          const city = clean(
            node.querySelector('.item__info .city')?.textContent ||
              node.querySelector('[class*="city"]')?.textContent ||
              '',
          );
          const tags = [...node.querySelectorAll('.item__tag, .tag, [class*="tag"]')]
            .map((element) => clean(element.textContent))
            .filter((tag) => tag && tag.length <= 20)
            .slice(0, 10);
          const rawText = node.innerText || '';
          return {
            url,
            title,
            company,
            salary,
            city,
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

    if (rawCards.length) {
      return rawCards.map(enrichZhaopinRaw);
    }
    const fallback = await extractJobLinks(page, {
      hrefPattern: '(?:zhaopin\\.com/(?:jobdetail|jobs?)/|jobs\\.zhaopin\\.com/)',
      cardSelectors: ['.joblist-box__item', '.joblist-box__itemclear', 'li', 'article'],
      titleSelectors: ['.item__title--name', '.item__title a', '.item__title', '[class*="title"] a', 'h3'],
      maxItems: 60,
    });
    return fallback.map(enrichZhaopinRaw);
  }
}
