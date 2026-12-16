import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGreeting } from '../src/greeting.js';

test('buildGreeting builds a complete greeting from profile and job', () => {
  const greeting = buildGreeting(
    {
      name: '张三',
      title: '前端开发工程师',
      years: '5',
      skills: 'React、Vue、TypeScript',
    },
    { keywords: ['前端开发'], greetingTemplate: '' },
    { title: '高级前端开发工程师', company: '示例科技' },
  );
  assert.ok(greeting.includes('张三'));
  assert.ok(greeting.includes('5年前端开发工程师经验'));
  assert.ok(greeting.includes('React、Vue、TypeScript'));
  assert.ok(greeting.includes('高级前端开发工程师'));
  assert.ok(greeting.includes('贵公司'));
  assert.ok(!greeting.includes('{'));
});

test('buildGreeting uses matched skills first and removes unknown variables', () => {
  const greeting = buildGreeting(
    { name: '李四', title: '后端工程师', years: '3', skills: 'Java、Spring、MySQL' },
    { keywords: ['Java'], greetingTemplate: '你好 {name}，我想应聘 {jobTitle}。{unknown}' },
    { title: 'Java 开发工程师', company: '示例', matchedSkills: ['Java', 'Spring'] },
  );
  assert.equal(greeting, '你好 李四，我想应聘 Java 开发工程师。');
});

test('buildGreeting falls back gracefully when fields are missing', () => {
  const greeting = buildGreeting({}, { keywords: [], greetingTemplate: '' }, {});
  assert.ok(greeting.includes('求职者'));
  assert.ok(greeting.includes('有相关工作经验'));
  assert.ok(greeting.includes('与岗位相关的核心技能'));
  assert.ok(greeting.includes('该岗位'));
  assert.ok(greeting.includes('贵公司'));
  assert.ok(!greeting.includes('{'));
});

test('buildGreeting is limited to 300 characters', () => {
  const greeting = buildGreeting(
    { name: '张三', title: '开发工程师', years: '5', skills: 'JavaScript' },
    { keywords: [], greetingTemplate: `${'很长的内容'.repeat(100)}{name}` },
    { title: '开发工程师', company: '示例' },
  );
  assert.ok(greeting.length <= 300);
});
