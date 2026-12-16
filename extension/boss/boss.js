(() => {
  const VERIFY_URL_PATTERN = /(?:verify|captcha|security[-_]?check|antispider|passport\/zp\/verify)/i;
  const VERIFY_TITLE_PATTERN =
    /安全验证|人机验证|滑动验证|访问验证|安全中心|验证中心|Security Verification|Just a moment/i;
  const VERIFY_TEXT_PATTERN =
    /请完成(?:安全)?验证|请按住滑块|拖动到最右边|访问验证|滑动验证|人机验证|安全验证|安全中心|验证中心|访问异常|操作过于频繁|请求过于频繁|Security Verification/i;
  const SEARCH_URL_PATTERN = /^https:\/\/www\.zhipin\.com\/web\/geek\/jobs?\/?(?:[?#]|$)/i;
  const NO_RESULTS_PATTERN = /没有找到|未找到|暂无(?:相关)?(?:职位|岗位)|换个关键词|没有符合/;

  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const cleanLines = (value) =>
    String(value || '')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

  function validJobLinks() {
    return [...document.querySelectorAll('a[href*="/job_detail/"]')].filter((anchor) => {
      try {
        return /\/job_detail\/[^/?#]+/i.test(new URL(anchor.getAttribute('href'), location.href).toString());
      } catch {
        return false;
      }
    });
  }

  function closestCard(anchor) {
    const selector =
      '.job-card-wrapper, .job-card-wrap, .job-card-body, .job-card, [class*="job-card"], li';
    const direct = anchor.closest(selector);
    if (direct) return direct;
    let node = anchor;
    for (let depth = 0; depth < 5 && node?.parentElement; depth += 1) node = node.parentElement;
    return node;
  }

  function cardToRaw(node, link) {
    if (!link) return null;
    let url;
    try {
      url = new URL(link.getAttribute('href'), location.href).toString();
    } catch {
      return null;
    }
    if (!/\/job_detail\/[^/?#]+/i.test(url)) return null;
    const text = (element) => clean(element?.innerText || '');
    const title =
      text(node?.querySelector('.job-name')) ||
      text(node?.querySelector('.job-title .name')) ||
      text(node?.querySelector('.job-title')) ||
      text(link.querySelector('span')) ||
      clean(link.getAttribute('title')) ||
      clean(link.innerText) ||
      '';
    const rawText = node?.innerText || link.innerText || '';
    const lines = cleanLines(rawText).slice(0, 40);
    return {
      url,
      title: title.slice(0, 200),
      company:
        text(node?.querySelector('.company-name')) ||
        text(node?.querySelector('.company-name a')) ||
        text(node?.querySelector('.company')),
      salary: text(node?.querySelector('.salary')),
      city: text(node?.querySelector('.job-area')) || text(node?.querySelector('.job-area-wrapper')),
      tags: [...(node?.querySelectorAll('.tag-list li') || [])].map((element) => text(element)).filter(Boolean),
      recruiter: text(node?.querySelector('.info-public')),
      lines,
      cardText: clean(rawText).slice(0, 3200),
    };
  }

  function extractJobs() {
    const wrappers = [...document.querySelectorAll('.job-card-wrapper, .job-card-wrap')];
    const nodes = wrappers.length ? wrappers : [...document.querySelectorAll('.job-card-body')];
    const jobs = [];
    const seen = new Set();
    for (const node of nodes) {
      const link = node.querySelector('a[href*="/job_detail/"]');
      const raw = cardToRaw(node, link);
      if (!raw || seen.has(raw.url)) continue;
      seen.add(raw.url);
      jobs.push(raw);
      if (jobs.length >= 60) return jobs;
    }
    if (jobs.length) return jobs;
    for (const link of validJobLinks()) {
      const raw = cardToRaw(closestCard(link), link);
      if (!raw || seen.has(raw.url)) continue;
      seen.add(raw.url);
      jobs.push(raw);
      if (jobs.length >= 60) break;
    }
    return jobs;
  }

  function pageState() {
    const url = location.href;
    const title = document.title;
    const text = (document.body?.innerText || '').slice(0, 50000);
    const securityCheck = /[?&]_security_check=/i.test(url);
    const onSearch = SEARCH_URL_PATTERN.test(url) && !securityCheck;
    const verification =
      securityCheck ||
      VERIFY_URL_PATTERN.test(url) ||
      VERIFY_TITLE_PATTERN.test(title) ||
      VERIFY_TEXT_PATTERN.test(text);
    const jobLinks = validJobLinks().length;
    const jobs = onSearch && !verification ? extractJobs() : [];
    const hasJobs = jobs.length > 0;
    const noResults = NO_RESULTS_PATTERN.test(text) && !hasJobs;
    const loginMarkers = /扫码登录|密码登录|验证码登录|手机号登录|登录\/注册|请先登录|登录后(?:查看|投递|申请|沟通)/;
    const login =
      !hasJobs &&
      !verification &&
      (/(?:\/login|\/passport|\/web\/user(?:\/|\?|$))/i.test(url) ||
        (loginMarkers.test(text.slice(0, 15000)) &&
          /登录\/注册|扫码登录|密码登录|验证码登录|手机号登录|请先登录/.test(text)));
    const ready = onSearch && !verification && !login && (hasJobs || noResults);
    return {
      url,
      title,
      onSearch,
      verification,
      login,
      ready,
      jobLinks,
      noResults,
      jobs,
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string' || !message.type.startsWith('JOBPILOT_BOSS_')) {
      return false;
    }
    try {
      sendResponse(pageState());
    } catch (error) {
      sendResponse({
        url: location.href,
        title: document.title,
        onSearch: false,
        verification: false,
        login: false,
        ready: false,
        jobs: [],
        error: String(error?.message || error),
      });
    }
    return false;
  });

  try {
    chrome.runtime.sendMessage({ type: 'JOBPILOT_BOSS_PAGE_READY' });
  } catch {
    // 扩展更新或重新加载时上下文可能失效，忽略即可。
  }
})();
