import { DEFAULT_GREETING } from './defaults.js';
import { cleanLine, splitList, truncate } from './utils.js';

function buildExperience(profile, keywords) {
  const rawYears = cleanLine(profile.years);
  const numericYears = Number(rawYears.replace(/年/g, ''));
  const title = cleanLine(profile.title) || keywords[0] || '';
  if (Number.isFinite(numericYears) && numericYears > 0) {
    return `${String(numericYears).replace(/\.0$/, '')}年${title || '相关岗位'}经验`;
  }
  if (rawYears) {
    const yearsText = /年$/.test(rawYears) ? rawYears : `${rawYears}年`;
    return `${yearsText}${title || '相关岗位'}经验`;
  }
  if (title) return `${title}方向`;
  return '有相关工作经验';
}

export function buildGreeting(profile, preferences, job = {}) {
  const keywords = splitList(preferences.keywords);
  const name = cleanLine(profile.name) || '求职者';
  const experience = buildExperience(profile, keywords);
  const skillList = job.matchedSkills?.length ? splitList(job.matchedSkills) : splitList(profile.skills);
  const skills = skillList.length
    ? `${skillList.slice(0, 4).join('、')}${skillList.length > 4 ? '等' : ''}`
    : '与岗位相关的核心技能';
  const jobTitle = cleanLine(job.title) || keywords[0] || '该岗位';
  const company = cleanLine(job.company) || '贵公司';
  const template = cleanLine(preferences.greetingTemplate) || DEFAULT_GREETING;

  const variables = {
    name,
    experience,
    skills,
    jobTitle,
    company,
    title: cleanLine(profile.title) || keywords[0] || '',
    years: cleanLine(profile.years),
    city: cleanLine(profile.city),
  };

  const rendered = template.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : '',
  );

  return truncate(
    rendered
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/，\s*，/g, '，')
      .replace(/。\s*。/g, '。')
      .replace(/\s+([，。！？])/g, '$1')
      .trim(),
    300,
  );
}

export const GREETING_VARIABLES = [
  { key: '{name}', label: '姓名' },
  { key: '{experience}', label: '经验概述' },
  { key: '{skills}', label: '技能' },
  { key: '{jobTitle}', label: '职位名称' },
  { key: '{company}', label: '公司名称' },
  { key: '{title}', label: '当前职位' },
  { key: '{years}', label: '工作年限' },
  { key: '{city}', label: '所在城市' },
];
