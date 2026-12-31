import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPrompt, resolveEffectiveDepth } from '../src/core/prompt-classifier.js';

test('marks trivial conversational inputs as isTrivial', () => {
  for (const text of ['', '  ', 'ok', 'yes!', 'thanks', 'continue', 'hi', 'lgtm']) {
    const res = classifyPrompt(text);
    assert.equal(res.isTrivial, true, `Expected trivial for: "${text}"`);
  }
});

test('does not mark short technical queries as trivial', () => {
  assert.equal(classifyPrompt('DSA').isTrivial, false);
  assert.equal(classifyPrompt('fix bug').isTrivial, false);
  assert.equal(classifyPrompt('why?').isTrivial, false);
});

test('classifies software development categories accurately', () => {
  assert.equal(classifyPrompt('react app crashes with TypeError undefined is not a function fix it').category, 'debugging');
  assert.equal(classifyPrompt('audit this endpoint for sql injection and xss vulnerability').category, 'security_audit');
  assert.equal(classifyPrompt('my postgres query is slow n+1 bottleneck optimize latency').category, 'performance');
  assert.equal(classifyPrompt('review my code and refactor for best practices').category, 'code_review');
  assert.equal(classifyPrompt('design scalable microservices system design and database schema').category, 'software_architecture');
  assert.equal(classifyPrompt('integrate stripe webhook api with oauth endpoint').category, 'api_integration');
  assert.equal(classifyPrompt('write a python script to rename files').category, 'coding');
});

test('classifies learning, research, writing, and productivity categories', () => {
  assert.equal(classifyPrompt('explain dynamic programming and sliding window time complexity').category, 'dsa');
  assert.equal(classifyPrompt('help me prepare for behavioral mock interview with star method').category, 'interview_prep');
  assert.equal(classifyPrompt('compare redis vs memcached pros and cons trade-offs').category, 'product_comparison');
  assert.equal(classifyPrompt('write a polite follow-up email with subject line to my manager').category, 'email');
  assert.equal(classifyPrompt('brainstorm creative names for my productivity startup ideas').category, 'brainstorming');
  assert.equal(classifyPrompt('create a 4 week study plan schedule and checklist').category, 'planning');
});

test('detects code snippets and ambiguous short drafts', () => {
  const codeRes = classifyPrompt('why is this broken\n```js\nconst x = await fetch(url);\n```');
  assert.equal(codeRes.hasCode, true);

  const vagueRes = classifyPrompt('help me fix this app');
  assert.equal(vagueRes.looksAmbiguous, true);
});

test('distinguishes conversational opinion questions from explicit teaching or engineering tasks', () => {
  const leetcodeOpinion =
    "Do you think when solving LeetCode problems, I should always go for the brute force approach in the very beginning? And then I should go for the optimized approach? Because I look at constraints and use STL or two-pointer sliding window. Am I doing correct?";
  const opHint = classifyPrompt(leetcodeOpinion);
  assert.equal(opHint.group, 'conversational');
  assert.equal(opHint.category, 'conversational_question');
  assert.equal(opHint.isConversational, true);
  assert.equal(opHint.requestsStructuredTeaching, false);
  assert.equal(resolveEffectiveDepth('detailed', opHint), 'light');
  assert.equal(resolveEffectiveDepth('engineering', opHint), 'light');

  const explicitTeach = classifyPrompt(
    'teach me graphs from zero using https://leetcode.com/problems/find-center-of-star-graph/description/ im beginner in cpp'
  );
  assert.equal(explicitTeach.group, 'learning_education');
  assert.equal(explicitTeach.requestsStructuredTeaching, true);
  assert.equal(resolveEffectiveDepth('engineering', explicitTeach), 'deep');

  const honestOpinion = classifyPrompt('Give me your honest opinion: is learning Rust worth it for a web developer?');
  assert.equal(honestOpinion.isConversational, true);
  assert.equal(resolveEffectiveDepth('detailed', honestOpinion), 'light');

  const wellFormed = classifyPrompt(
    'Summarize the key differences between HTTP/2 and HTTP/3 for backend engineers. Keep the explanation concise and highlight real-world migration trade-offs.'
  );
  assert.equal(wellFormed.isWellFormed, true);
  assert.equal(resolveEffectiveDepth('detailed', wellFormed), 'light');
});
