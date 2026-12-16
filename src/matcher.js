import { cleanLine, splitList, truncate } from './utils.js';

const SALARY_RANGE_SOURCE =
  '(?<low>\\d+(?:\\.\\d+)?)\\s*(?<u1>k|千|万)?\\s*(?:元)?\\s*(?:-|~|—|–|至)\\s*(?<high>\\d+(?:\\.\\d+)?)\\s*(?<u2>k|千|万)?\\s*(?:元)?(?:\\s*\\/\\s*(?<per>天|月|年))?(?:\\s*[·•]\\s*(?<months>\\d+)\\s*薪)?';
const SALARY_SINGLE_SOURCE =
  '(?<low>\\d+(?:\\.\\d+)?)\\s*(?<u>k|千|万)\\s*(?:元)?(?:\\s*\\/\\s*(?<per>天|月|年))?(?:\\s*[·•]\\s*(?<months>\\d+)\\s*薪)?';
const SALARY_SINGLE_YUAN_SOURCE =
  '(?<low>\\d+(?:\\.\\d+)?)\\s*元\\s*\\/\\s*(?<per>天|月|年)';

export const AVERAGE_WORK_DAYS = 21.75;

function toYuan(amount, unit) {
  const normalized = String(unit || '').toLowerCase();
  if (normalized === '万') return amount * 10000;
  if (normalized === 'k' || normalized === '千') return amount * 1000;
  return amount;
}

function toMonthlyK(yuan, per) {
  if (per === '年') return yuan / 12 / 1000;
  if (per === '天') return (yuan * AVERAGE_WORK_DAYS) / 1000;
  return yuan / 1000;
}

function roundK(value) {
  return Math.round(value * 10) / 10;
}

function salaryFromGroups(groups, raw) {
  const lowAmount = Number(groups.low);
  const highAmount = Number(groups.high ?? groups.low);
  if (!Number.isFinite(lowAmount) || !Number.isFinite(highAmount)) return null;
  const lowUnit = groups.u1 || groups.u2 || groups.u || '';
  const highUnit = groups.u2 || groups.u1 || groups.u || '';
  const per = groups.per || '';
  let minK = toMonthlyK(toYuan(lowAmount, lowUnit), per);
  let maxK = toMonthlyK(toYuan(highAmount, highUnit), per);
  if (minK > maxK) [minK, maxK] = [maxK, minK];
  const months = Number(groups.months) || 12;
  return {
    minK: roundK(minK),
    maxK: roundK(maxK),
    months,
    raw,
  };
}

function hasSalaryEvidence(match) {
  const groups = match.groups || {};
  if (groups.u || groups.u1 || groups.u2) return true;
  if (groups.per) return true;
  if (/元/.test(match[0])) return true;
  return false;
}

export function parseSalary(text) {
  if (!text) return null;
  const source = cleanLine(text);
  if (!source) return null;
  if (/面议|negotiable/i.test(source)) return null;
  const range = new RegExp(SALARY_RANGE_SOURCE, 'i').exec(source);
  if (range && hasSalaryEvidence(range)) {
    const parsed = salaryFromGroups(range.groups, range[0]);
    if (parsed && parsed.minK > 0 && parsed.maxK > 0) return parsed;
  }
  const single = new RegExp(SALARY_SINGLE_SOURCE, 'i').exec(source);
  if (single) {
    const parsed = salaryFromGroups(single.groups, single[0]);
    if (parsed && parsed.minK > 0 && parsed.maxK > 0) return parsed;
  }
  const singleYuan = new RegExp(SALARY_SINGLE_YUAN_SOURCE, 'i').exec(source);
  if (singleYuan) {
    const parsed = salaryFromGroups(singleYuan.groups, singleYuan[0]);
    if (parsed && parsed.minK > 0 && parsed.maxK > 0) return parsed;
  }
  return null;
}

export function findSalaryText(text) {
  if (!text) return '';
  const lines = String(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const rangeRe = new RegExp(SALARY_RANGE_SOURCE, 'gi');
  for (const line of lines) {
    for (const match of line.matchAll(rangeRe)) {
      if (!hasSalaryEvidence(match)) continue;
      if (!match.groups?.u1 && !match.groups?.u2 && !match.groups?.per && !/元/.test(match[0])) continue;
      return match[0].trim();
    }
  }
  const singleRe = new RegExp(SALARY_SINGLE_SOURCE, 'gi');
  for (const line of lines) {
    for (const match of line.matchAll(singleRe)) {
      return match[0].trim();
    }
  }
  const yuanRe = new RegExp(SALARY_SINGLE_YUAN_SOURCE, 'gi');
  for (const line of lines) {
    for (const match of line.matchAll(yuanRe)) {
      return match[0].trim();
    }
  }
  return '';
}

export function normalizeCity(value) {
  return cleanLine(value)
    .split(/[·\-—–\s]/)
    .filter(Boolean)[0]
    ?.replace(/市$/, '')
    ?.trim() || '';
}

export function cityMatches(jobCity, wantedCities) {
  const wanted = splitList(wantedCities).map(normalizeCity).filter(Boolean);
  if (!wanted.length) return true;
  const city = cleanLine(jobCity);
  if (!city) return false;
  const normalized = normalizeCity(city);
  return wanted.some((item) => item === normalized || city.includes(item));
}

function partialTitleHits(keyword, title) {
  const normalizedKeyword = keyword.toLowerCase();
  if (normalizedKeyword.length < 4) return [];
  const normalizedTitle = title.toLowerCase();
  const parts = [
    normalizedKeyword.slice(0, 2),
    normalizedKeyword.slice(-2),
  ];
  return [...new Set(parts)].filter((part) => part.length >= 2 && normalizedTitle.includes(part));
}

function normalizeYears(value) {
  const text = cleanLine(value).replace(/年/g, '');
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function matchJob(job, profile, preferences) {
  const keywords = splitList(preferences.keywords);
  const cities = splitList(preferences.cities);
  const excludes = splitList(preferences.excludeKeywords);
  const skills = splitList(profile.skills);
  const title = cleanLine(job.title);
  const titleLower = title.toLowerCase();
  const tags = Array.isArray(job.tags) ? job.tags : splitList(job.tags);
  const description = cleanLine(job.description);
  const company = cleanLine(job.company);
  const bodyText = [company, description, tags.join(' '), job.experience, job.degree, job.salary]
    .filter(Boolean)
    .join(' ');
  const bodyLower = bodyText.toLowerCase();
  const allLower = `${titleLower} ${bodyLower}`;

  const reasons = [];
  const excludedReasons = [];
  let score = 0;

  for (const exclude of excludes) {
    if (allLower.includes(exclude.toLowerCase())) {
      excludedReasons.push(`命中排除词「${exclude}」`);
    }
  }

  const titleHits = [];
  const textHits = [];
  const partialHits = [];
  for (const keyword of keywords) {
    const keywordLower = keyword.toLowerCase();
    if (titleLower.includes(keywordLower)) {
      titleHits.push(keyword);
    } else if (bodyLower.includes(keywordLower)) {
      textHits.push(keyword);
    } else {
      const partial = partialTitleHits(keyword, title);
      if (partial.length) partialHits.push({ keyword, parts: partial });
    }
  }

  if (keywords.length && !titleHits.length && !textHits.length && !partialHits.length) {
    excludedReasons.push('未命中关键词');
  }

  if (titleHits.length) {
    score += 38 + Math.min(12, (titleHits.length - 1) * 6);
    reasons.push(`标题命中「${titleHits.slice(0, 3).join('、')}」`);
  }
  if (partialHits.length) {
    score += 18;
    reasons.push(`标题相关「${[...new Set(partialHits.flatMap((hit) => hit.parts))].slice(0, 2).join('、')}」`);
  }
  if (textHits.length) {
    score += Math.min(16, textHits.length * 8);
    reasons.push(`描述命中「${textHits.slice(0, 3).join('、')}」`);
  }

  const matchedSkills = [];
  for (const skill of skills) {
    if (skill.length < 2) continue;
    if (allLower.includes(skill.toLowerCase()) && !matchedSkills.some((item) => item.toLowerCase() === skill.toLowerCase())) {
      matchedSkills.push(skill);
    }
  }
  if (matchedSkills.length) {
    score += Math.min(12, matchedSkills.length * 4);
    reasons.push(`技能匹配：${matchedSkills.slice(0, 4).join('、')}`);
  }

  if (cities.length) {
    const city = cleanLine(job.city);
    if (city) {
      if (cityMatches(city, cities)) {
        score += 12;
        reasons.push(`城市符合：${normalizeCity(city)}`);
      } else {
        excludedReasons.push(`城市不符：${city}`);
      }
    }
  }

  const salaryMin = Number(preferences.salaryMin) || 0;
  if (salaryMin > 0) {
    const salary = parseSalary(job.salary);
    if (salary) {
      if (salary.maxK < salaryMin) {
        excludedReasons.push(`薪资低于期望：${truncate(cleanLine(job.salary), 30, '')}`);
      } else if (salary.minK >= salaryMin) {
        score += 10;
        reasons.push('薪资符合期望');
      } else {
        score += 6;
        reasons.push('薪资上限达到期望');
      }
    }
  }

  const experience = normalizeYears(profile.years);
  if (experience !== null && job.experience) {
    const requirement = parseExperienceRequirement(job.experience);
    if (requirement) {
      if (experience + 0.5 < requirement.min) {
        score -= 6;
        reasons.push('经验要求偏高');
      } else if (experience >= requirement.min) {
        score += 3;
      }
    }
  }

  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    reasons: reasons.slice(0, 6),
    excluded: excludedReasons.length > 0,
    excludedReason: excludedReasons[0] || '',
    matchedSkills,
  };
}

export function parseExperienceRequirement(text) {
  const source = cleanLine(text);
  if (!source) return null;
  if (/经验不限|不限经验/.test(source) || /^不限$/.test(source)) {
    return { min: 0, max: Infinity };
  }
  if (/应届|在校|实习/.test(source)) return { min: 0, max: 1 };
  const range = source.match(/(\d+(?:\.\d+)?)\s*[-~–—至]\s*(\d+(?:\.\d+)?)\s*年/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const above = source.match(/(\d+(?:\.\d+)?)\s*年以上/);
  if (above) return { min: Number(above[1]), max: Infinity };
  const below = source.match(/(\d+(?:\.\d+)?)\s*年以下/);
  if (below) return { min: 0, max: Number(below[1]) };
  const single = source.match(/(\d+(?:\.\d+)?)\s*年/);
  if (single) return { min: Number(single[1]), max: Number(single[1]) + 1 };
  return null;
}

export function isJobMatch(match, preferences) {
  const threshold = Number(preferences.minScore);
  const minScore = Number.isFinite(threshold) ? threshold : 35;
  return !match.excluded && match.score >= minScore;
}
