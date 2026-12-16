export const PLATFORM_ORDER = ['boss', 'liepin', 'zhaopin', 'job51'];

export const PLATFORM_META = {
  boss: {
    id: 'boss',
    name: 'BOSS直聘',
    short: 'BOSS',
    brand: '#0aa6a6',
    description: '先「立即沟通」，再发送招呼语',
    hint: '搜索和投递由 BOSS 专用 Chrome 中的 JobPilot 浏览器助手执行；如遇安全验证，请在浏览器中手动完成。',
    loginUrl: 'https://www.zhipin.com/web/user/?ka=header-login',
    homepage: 'https://www.zhipin.com/',
  },
  liepin: {
    id: 'liepin',
    name: '猎聘',
    short: '猎',
    brand: '#e86a17',
    description: '申请职位并使用平台在线简历',
    hint: '建议先在猎聘完善在线简历；工具会点击「申请职位」并确认投递。',
    loginUrl: 'https://www.liepin.com/',
    homepage: 'https://www.liepin.com/',
  },
  zhaopin: {
    id: 'zhaopin',
    name: '智联招聘',
    short: '智',
    brand: '#2f6fed',
    description: '选择在线简历并投递',
    hint: '请先在智联招聘完善在线简历；如页面要求安全验证，请手动完成。',
    loginUrl: 'https://www.zhaopin.com/',
    homepage: 'https://www.zhaopin.com/',
  },
  job51: {
    id: 'job51',
    name: '前程无忧',
    short: '51',
    brand: '#ff6a00',
    description: '在搜索结果中直接投递',
    hint: '「投递」职位会自动点击投递；「去聊聊」属于沟通型职位，会尝试发送招呼语。',
    loginUrl: 'https://we.51job.com/pc/home',
    homepage: 'https://we.51job.com/pc/home',
  },
};
