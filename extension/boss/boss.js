(() => {
  const VERIFY_URL_PATTERN = /(?:verify|captcha|security[-_]?check|antispider|passport\/zp\/verify)/i;
  const VERIFY_TITLE_PATTERN =
    /安全验证|人机验证|滑动验证|访问验证|安全中心|验证中心|Security Verification|Just a moment/i;
  const VERIFY_TEXT_PATTERN =
    /请完成(?:安全)?验证|请按住滑块|拖动到最右边|访问验证|滑动验证|人机验证|安全验证|安全中心|验证中心|访问异常|操作过于频繁|请求过于频繁|Security Verification/i;
  const SEARCH_URL_PATTERN = /^https:\/\/www\.zhipin\.com\/web\/geek\/jobs?\/?(?:[?#]|$)/i;
  const NO_RESULTS_PATTERN = /没有找到|未找到|暂无(?:相关)?(?:职位|岗位)|换个关键词|没有符合/;
  const APPLY_TEXT_PATTERN = /^(?:立即沟通|立即申请|申请职位|投递简历)$/;
  const ALREADY_TEXT_PATTERN = /^(?:继续沟通|已沟通|已投递|已申请职位|已申请)$/;

  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

  function isVisible(element) {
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
  }

  function inspectElement(element, { html = false } = {}) {
    const className = String(element.className || '').slice(0, 260);
    const text = clean(element.innerText || element.value || element.getAttribute('aria-label') || element.getAttribute('title') || '').slice(0, 200);
    const info = {
      tag: element.tagName.toLowerCase(),
      text,
      id: element.id || '',
      className,
      href: element.getAttribute('href') || '',
      type: element.getAttribute('type') || '',
      role: element.getAttribute('role') || '',
      aria: element.getAttribute('aria-label') || '',
      title: element.getAttribute('title') || '',
      placeholder: element.getAttribute('placeholder') || '',
      visible: isVisible(element),
      rect: (() => {
        const rect = element.getBoundingClientRect();
        return [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)];
      })(),
    };
    if (html) info.outerHTML = String(element.outerHTML || '').slice(0, 1800);
    return info;
  }

  function inspectPage() {
    const text = document.body?.innerText || '';
    const clickables = [
      ...document.querySelectorAll(
        'a, button, [role="button"], input[type="button"], input[type="submit"], .btn, [class*="btn"]',
      ),
    ]
      .filter(isVisible)
      .slice(0, 220)
      .map((element) => {
        const base = inspectElement(element);
        const important = /沟通|投递|申请|继续|登录|注册|安全验证|验证|发送|关闭|确定/.test(
          `${base.text} ${base.href} ${base.className}`,
        );
        return inspectElement(element, { html: important });
      });
    const inputs = [...document.querySelectorAll('input, textarea, [contenteditable="true"]')]
      .filter(isVisible)
      .slice(0, 60)
      .map((element) => inspectElement(element));
    const keywords = [
      '立即沟通',
      '继续沟通',
      '已沟通',
      '已投递',
      '申请职位',
      '立即申请',
      '投递简历',
      '安全验证',
      '验证码',
      '登录/注册',
      '扫码登录',
      '发送',
      '聊天',
    ].filter((keyword) => text.includes(keyword));
    const probeSelectors = [
      '.btn-startchat',
      'a.btn-startchat',
      '.op-btn-chat',
      'button',
      'a',
      'textarea',
      '[contenteditable="true"]',
      '.chat-input',
      '#chat-input',
      '[class*="chat"]',
      '[class*="message"]',
    ];
    const probes = {};
    for (const selector of probeSelectors) {
      try {
        probes[selector] = document.querySelectorAll(selector).length;
      } catch {
        probes[selector] = -1;
      }
    }
    return {
      url: location.href,
      title: document.title,
      readyState: document.readyState,
      bodyText: text.slice(0, 6000),
      keywords,
      probes,
      iframes: document.querySelectorAll('iframe').length,
      clickables,
      inputs,
      verification:
        VERIFY_URL_PATTERN.test(location.href) ||
        VERIFY_TITLE_PATTERN.test(document.title) ||
        VERIFY_TEXT_PATTERN.test(text.slice(0, 50000)),
    };
  }

  function clickableText(element) {
    return clean(
      element?.innerText ||
        element?.value ||
        element?.getAttribute?.('aria-label') ||
        element?.getAttribute?.('title') ||
        '',
    );
  }

  function inTopArea(element) {
    const rect = element.getBoundingClientRect();
    return rect.top >= 0 && rect.top < Math.min(window.innerHeight, 760);
  }

  function accessibleDocuments() {
    const documents = [];
    const seen = new Set();
    const visit = (doc, depth) => {
      if (!doc || seen.has(doc) || depth > 3) return;
      seen.add(doc);
      documents.push(doc);
      let frames = [];
      try {
        frames = [...doc.querySelectorAll('iframe')];
      } catch {
        frames = [];
      }
      for (const frame of frames) {
        try {
          const frameDocument = frame.contentDocument;
          if (frameDocument) visit(frameDocument, depth + 1);
        } catch {
          // 跨域 iframe 不参与。
        }
      }
    };
    visit(document, 0);
    return documents;
  }

  function accessibleBodyText() {
    return accessibleDocuments()
      .map((doc) => {
        try {
          return doc.body?.innerText || '';
        } catch {
          return '';
        }
      })
      .join('\n');
  }

  function findApplyButton() {
    const preferred = ['.btn-startchat', '.btn-startchat-wrap a', '.op-btn-chat'];
    for (const selector of preferred) {
      const candidates = [...document.querySelectorAll(selector)].filter(isVisible);
      if (!candidates.length) continue;
      candidates.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      return candidates[0];
    }
    const candidates = [...document.querySelectorAll('a, button, [role="button"], .btn')]
      .filter(isVisible)
      .filter(inTopArea)
      .filter((element) => {
        const text = clickableText(element);
        return APPLY_TEXT_PATTERN.test(text) || ALREADY_TEXT_PATTERN.test(text);
      });
    candidates.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    return candidates[0] || null;
  }

  function describeApplyButton(button) {
    return {
      text: clickableText(button).slice(0, 80),
      tag: button.tagName.toLowerCase(),
      className: String(button.className || '').slice(0, 180),
      id: button.id || '',
      ka: button.getAttribute('ka') || '',
      isFriend: button.getAttribute('data-isfriend') || '',
      redirectUrl: button.getAttribute('redirect-url') || '',
      dataUrl: button.getAttribute('data-url') || '',
    };
  }

  function applyState() {
    const base = pageState();
    const button = findApplyButton();
    const buttonInfo = button ? describeApplyButton(button) : null;
    return {
      ...base,
      onJobDetail: /\/job_detail\/[^/?#]+\.html/i.test(location.href),
      ready: document.readyState === 'complete',
      applyButton: buttonInfo,
      alreadyApplied: Boolean(
        buttonInfo &&
          (buttonInfo.isFriend === 'true' ||
            /继续沟通|已沟通|已投递|已申请/.test(buttonInfo.text)),
      ),
    };
  }

  function clickApplyButton() {
    const state = applyState();
    if (state.verification || state.login) {
      return { clicked: false, state };
    }
    if (state.alreadyApplied) {
      return { clicked: false, state, alreadyApplied: true };
    }
    const button = findApplyButton();
    if (!button) return { clicked: false, state };
    const buttonInfo = describeApplyButton(button);
    try {
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch {
      // 滚动失败不影响点击。
    }
    try {
      button.click();
    } catch (error) {
      return { clicked: false, state, button: buttonInfo, error: String(error?.message || error) };
    }
    return { clicked: true, state, button: buttonInfo };
  }

  function looksLikeSearchInput(element) {
    const haystack = `${element?.className || ''} ${element?.id || ''} ${element?.getAttribute?.('placeholder') || ''}`;
    return /search|搜索/i.test(haystack);
  }

  function findChatInput() {
    const selectors = [
      '#boss-chat-editor-input',
      '.bosschat-chat-input',
      '.chat-input [contenteditable="true"]',
      '.chat-input textarea',
      '.chat-input input[type="text"]',
      '#chat-input',
      'textarea',
      '[contenteditable="true"]',
      '[class*="chat"] input[type="text"]',
      '[class*="message"] textarea',
    ];
    const documents = accessibleDocuments();
    for (const selector of selectors) {
      for (const doc of documents) {
        let candidates = [];
        try {
          candidates = [...doc.querySelectorAll(selector)];
        } catch {
          continue;
        }
        for (const element of candidates) {
          if (!isVisible(element) || looksLikeSearchInput(element)) continue;
          if (element.matches('textarea, input[type="text"]') || element.isContentEditable) {
            return element;
          }
          const nested = element.querySelector(
            'textarea, input[type="text"], [contenteditable="true"]',
          );
          if (nested && isVisible(nested) && !looksLikeSearchInput(nested)) return nested;
        }
      }
    }
    return null;
  }

  function isDisabledButton(element) {
    return Boolean(
      element?.disabled ||
        element?.getAttribute?.('aria-disabled') === 'true' ||
        /\bdisabled\b|btn-disabled/i.test(String(element?.className || '')),
    );
  }

  function findSendButton() {
    const preferred = ['.btn-send', '[class*="send-btn"]', 'button[class*="send"]'];
    const documents = accessibleDocuments();
    for (const selector of preferred) {
      for (const doc of documents) {
        let candidates = [];
        try {
          candidates = [...doc.querySelectorAll(selector)];
        } catch {
          continue;
        }
        for (const element of candidates) {
          if (isVisible(element) && !isDisabledButton(element)) return element;
        }
      }
    }
    for (const doc of documents) {
      let candidates = [];
      try {
        candidates = [...doc.querySelectorAll('button, a, [role="button"], .btn')];
      } catch {
        continue;
      }
      for (const element of candidates.filter(isVisible)) {
        if (isDisabledButton(element)) continue;
        if (/^(?:发送|发送消息|发送信息)$/.test(clickableText(element))) return element;
      }
    }
    return null;
  }

  function chatState() {
    const base = pageState();
    const text = accessibleBodyText();
    const input = findChatInput();
    return {
      ...base,
      chatLike:
        /\/web\/geek\/chat|\/chat(?:\/|$|\?)/i.test(location.href) ||
        /发送|输入消息|聊天|沟通中|继续沟通/.test(text),
      notFriend: /不在好友列表|无法沟通/.test(text),
      inputAvailable: Boolean(input),
      sendButtonAvailable: Boolean(findSendButton()),
    };
  }

  function fillChatInput(input, greeting) {
    const doc = input.ownerDocument || document;
    const view = doc.defaultView || window;
    try {
      input.focus();
    } catch {
      // 继续尝试填写。
    }
    if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
      const prototype =
        input.tagName === 'TEXTAREA'
          ? view.HTMLTextAreaElement.prototype
          : view.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (setter) setter.call(input, greeting);
      else input.value = greeting;
      input.dispatchEvent(new view.Event('input', { bubbles: true }));
      input.dispatchEvent(new view.Event('change', { bubbles: true }));
    } else {
      try {
        const selection = view.getSelection();
        const range = doc.createRange();
        range.selectNodeContents(input);
        selection?.removeAllRanges();
        selection?.addRange(range);
        doc.execCommand('insertText', false, greeting);
      } catch {
        // 下面还有直接写入的兜底。
      }
      if (!clean(input.innerText).includes(clean(greeting))) {
        input.textContent = greeting;
        input.dispatchEvent(
          new (view.InputEvent || InputEvent)('input', {
            bubbles: true,
            inputType: 'insertText',
            data: greeting,
          }),
        );
      }
    }
    return clean(input.value || input.innerText || '').includes(clean(greeting));
  }

  async function sendGreeting(greeting) {
    const state = chatState();
    if (state.verification || state.login) return { sent: false, state };
    if (state.notFriend) return { sent: false, state, notFriend: true };
    const input = findChatInput();
    if (!input) return { sent: false, state, noInput: true };
    const filled = fillChatInput(input, greeting);
    if (!filled) return { sent: false, state, inputNotFilled: true };
    await sleep(250);
    let sendButton = findSendButton();
    const sendButtonDeadline = Date.now() + 2000;
    while (!sendButton && Date.now() < sendButtonDeadline) {
      await sleep(150);
      sendButton = findSendButton();
    }
    let clickedSend = false;
    if (sendButton) {
      try {
        sendButton.click();
        clickedSend = true;
      } catch {
        // 下面尝试回车发送。
      }
    }
    if (!clickedSend) {
      const current = findChatInput();
      if (current) {
        try {
          current.focus();
          const view = current.ownerDocument?.defaultView || window;
          const KeyboardEventConstructor = view.KeyboardEvent || KeyboardEvent;
          current.dispatchEvent(
            new KeyboardEventConstructor('keydown', {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              which: 13,
              bubbles: true,
              cancelable: true,
            }),
          );
          current.dispatchEvent(
            new KeyboardEventConstructor('keyup', {
              key: 'Enter',
              code: 'Enter',
              keyCode: 13,
              which: 13,
              bubbles: true,
            }),
          );
        } catch {
          // 忽略，交给后台判断失败。
        }
      }
    }
    await sleep(800);
    const after = chatState();
    const bodyText = accessibleBodyText();
    const successMarker = /发送成功|已发送|已送达/.test(bodyText);
    const currentInput = findChatInput();
    const inputCleared =
      !currentInput || !clean(currentInput.value || currentInput.innerText || '').includes(clean(greeting));
    return {
      sent: clickedSend || successMarker || inputCleared,
      clickedSend,
      successMarker,
      inputCleared,
      state: after,
    };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string' || !message.type.startsWith('JOBPILOT_BOSS_')) {
      return false;
    }
    if (message.type === 'JOBPILOT_BOSS_SEND_GREETING') {
      void sendGreeting(String(message.greeting || '')).then(sendResponse).catch((error) => {
        sendResponse({ sent: false, error: String(error?.message || error) });
      });
      return true;
    }
    try {
      if (message.type === 'JOBPILOT_BOSS_APPLY_STATE') {
        sendResponse(applyState());
      } else if (message.type === 'JOBPILOT_BOSS_APPLY_CLICK') {
        sendResponse(clickApplyButton());
      } else if (message.type === 'JOBPILOT_BOSS_CHAT_STATE') {
        sendResponse(chatState());
      } else {
        sendResponse(message.type === 'JOBPILOT_BOSS_INSPECT' ? inspectPage() : pageState());
      }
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
