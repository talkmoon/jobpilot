import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cityMatches,
  findSalaryText,
  isJobMatch,
  matchJob,
  normalizeCity,
  parseExperienceRequirement,
  parseSalary,
} from '../src/matcher.js';

test('parseSalary converts common salary formats to monthly K', () => {
  assert.deepEqual(
    { minK: parseSalary('10-30k').minK, maxK: parseSalary('10-30k').maxK },
    { minK: 10, maxK: 30 },
  );
  const wan = parseSalary('1-1.5万·14薪');
  assert.equal(wan.minK, 10);
  assert.equal(wan.maxK, 15);
  assert.equal(wan.months, 14);

  const mixed = parseSalary('8千-1.2万');
  assert.equal(mixed.minK, 8);
  assert.equal(mixed.maxK, 12);

  const daily = parseSalary('300-500元/天');
  assert.equal(daily.minK, 6.5);
  assert.equal(daily.maxK, 10.9);

  const annual = parseSalary('20-40万/年');
  assert.equal(annual.minK, 16.7);
  assert.equal(annual.maxK, 33.3);

  const yuanMonthly = parseSalary('10000-15000元/月');
  assert.equal(yuanMonthly.minK, 10);
  assert.equal(yuanMonthly.maxK, 15);

  assert.equal(parseSalary('面议'), null);
  assert.equal(parseSalary('1-3年'), null);
  assert.equal(parseSalary(''), null);
});

test('findSalaryText ignores year ranges and finds salary lines', () => {
  assert.equal(findSalaryText('5-10年\n10-30k·14薪\n本科'), '10-30k·14薪');
  assert.equal(findSalaryText('1-3年\n本科\n薪资面议'), '');
  assert.equal(findSalaryText('月薪 1.2-1.6万'), '1.2-1.6万');
});

test('city normalization and matching', () => {
  assert.equal(normalizeCity('上海·浦东新区'), '上海');
  assert.equal(normalizeCity('北京市'), '北京');
  assert.equal(normalizeCity('西安-雁塔区'), '西安');
  assert.equal(cityMatches('上海·浦东新区', ['上海']), true);
  assert.equal(cityMatches('上海·浦东新区', ['北京', '上海']), true);
  assert.equal(cityMatches('北京', ['上海']), false);
  assert.equal(cityMatches('', ['上海']), false);
});

test('parseExperienceRequirement understands common ranges', () => {
  assert.deepEqual(parseExperienceRequirement('3-5年'), { min: 3, max: 5 });
  assert.deepEqual(parseExperienceRequirement('5年以上'), { min: 5, max: Infinity });
  assert.deepEqual(parseExperienceRequirement('经验不限'), { min: 0, max: Infinity });
  assert.deepEqual(parseExperienceRequirement('应届生'), { min: 0, max: 1 });
  assert.equal(parseExperienceRequirement('学历不限'), null);
});

test('matchJob scores matching jobs and explains why', () => {
  const job = {
    title: '高级前端开发工程师',
    company: '示例科技',
    salary: '20-30k·14薪',
    city: '上海·浦东新区',
    tags: ['React', 'TypeScript'],
    description: '负责 React 应用开发',
    experience: '3-5年',
    degree: '本科',
  };
  const profile = { skills: 'React, TypeScript, Node.js', years: '5' };
  const preferences = {
    keywords: ['前端开发'],
    cities: ['上海'],
    salaryMin: 20,
    excludeKeywords: ['外包'],
    minScore: 35,
  };
  const result = matchJob(job, profile, preferences);
  assert.equal(result.excluded, false);
  assert.ok(result.score >= 65);
  assert.deepEqual(result.matchedSkills, ['React', 'TypeScript']);
  assert.ok(result.reasons.some((reason) => reason.includes('标题命中')));
  assert.ok(result.reasons.some((reason) => reason.includes('城市符合')));
  assert.ok(result.reasons.some((reason) => reason.includes('薪资符合')));
  assert.equal(isJobMatch(result, preferences), true);
});

test('matchJob excludes mismatched city, salary, keyword and exclude words', () => {
  const baseJob = {
    title: '高级前端开发工程师',
    company: '示例科技',
    salary: '20-30k',
    city: '上海·浦东新区',
    tags: ['React'],
    description: '负责 React 应用开发',
  };
  const preferences = {
    keywords: ['前端开发'],
    cities: ['上海'],
    salaryMin: 20,
    excludeKeywords: ['外包'],
    minScore: 35,
  };

  const city = matchJob(baseJob, { skills: 'React', years: '5' }, { ...preferences, cities: ['北京'] });
  assert.equal(city.excluded, true);
  assert.ok(city.excludedReason.includes('城市不符'));

  const salary = matchJob({ ...baseJob, salary: '10-15k' }, { skills: 'React', years: '5' }, preferences);
  assert.equal(salary.excluded, true);
  assert.ok(salary.excludedReason.includes('薪资低于期望'));

  const excludedWord = matchJob(
    { ...baseJob, description: '这是一个外包项目' },
    { skills: 'React', years: '5' },
    preferences,
  );
  assert.equal(excludedWord.excluded, true);
  assert.ok(excludedWord.excludedReason.includes('外包'));

  const keyword = matchJob(
    { ...baseJob, title: '产品经理', description: '负责产品规划' },
    { skills: 'React', years: '5' },
    preferences,
  );
  assert.equal(keyword.excluded, true);
  assert.equal(keyword.excludedReason, '未命中关键词');
});

test('partial title matches are kept for related titles', () => {
  const result = matchJob(
    { title: 'Web前端工程师', company: '示例', salary: '20-30k', city: '上海', tags: [], description: '' },
    { skills: '', years: '' },
    { keywords: ['前端开发'], cities: [], salaryMin: 0, excludeKeywords: [], minScore: 15 },
  );
  assert.equal(result.excluded, false);
  assert.ok(result.reasons.some((reason) => reason.includes('前端')));
  assert.equal(isJobMatch(result, { minScore: 15 }), true);
  assert.equal(isJobMatch(result, { minScore: 80 }), false);
});
