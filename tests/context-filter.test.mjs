import test from 'node:test';
import assert from 'node:assert/strict';
import { filterConversationContext } from '../src/core/context-filter.js';
import { classifyPrompt } from '../src/core/prompt-classifier.js';

const STAR_GRAPH_BLUEPRINT_HISTORY = [
  'User: # Role: Senior DSA Instructor & Personal Coding Mentor',
  '## Teaching Methodology — Follow This Sequence',
  'LeetCode Problem: Find Center of Star Graph (https://leetcode.com/problems/find-center-of-star-graph/description/)',
  'Use extremely simple analogies and small ASCII diagrams.',
  'Begin with Stage 1 only. Do not reveal the solution or jump ahead.',
  '',
  'Assistant: Stage 1: A graph has vertices (nodes) and edges connecting them.',
].join('\n');

const LEETCODE_OPINION_DRAFT =
  "Do you think when solving LeetCode problems, I should always go for the brute force approach in the very beginning? And then I should go for the optimized approach? Because when I am solving a particular question on LeetCode, I just look at the constraints and try to come up with a very optimized solution where I'm thinking that if I'm using a certain STL then I might benefit. And if I'm using a certain technique, call it two-pointer sliding window or something like that, then I can make the solution much more reliable with its constraints. So I'm never thinking about the brute force approach. Am I doing correct?";

test('drops unrelated Star Graph teaching blueprint when refining LeetCode opinion question', () => {
  const hint = classifyPrompt(LEETCODE_OPINION_DRAFT);
  const res = filterConversationContext({
    draft: LEETCODE_OPINION_DRAFT,
    rawContext: STAR_GRAPH_BLUEPRINT_HISTORY,
    hint,
  });
  assert.equal(res.usedContext, false);
  assert.equal(res.filteredContext, '');
  assert.equal(res.isFollowUp, false);
  assert.equal(res.hadPriorDirectives, true);
  assert.ok(res.droppedTurns >= 1);
});

test('keeps factual topic for genuine follow-up while stripping prior-task stage directives', () => {
  const followUp = 'ok can you give me the code in cpp so that i can paste it right away in my leetcode';
  const hint = classifyPrompt(followUp);
  const res = filterConversationContext({
    draft: followUp,
    rawContext: STAR_GRAPH_BLUEPRINT_HISTORY,
    hint,
  });
  assert.equal(res.usedContext, true);
  assert.equal(res.isFollowUp, true);
  assert.match(res.filteredContext, /Find Center of Star Graph/);
  assert.equal(/Begin with Stage 1 only/i.test(res.filteredContext), false);
  assert.equal(/Teaching Methodology/i.test(res.filteredContext), false);
  assert.equal(/# Role:/i.test(res.filteredContext), false);
  assert.ok(res.strippedDirectiveLines >= 3);
});

test('keeps relevant non-directive background for short technical follow-up', () => {
  const history = 'User: I am building a Node.js + Postgres expense tracker API with Prisma.\n\nAssistant: Great, what part would you like to design next?';
  const followUp = 'How should I structure error handling for the routes?';
  const res = filterConversationContext({
    draft: followUp,
    rawContext: history,
    hint: classifyPrompt(followUp),
  });
  assert.equal(res.usedContext, true);
  assert.equal(res.isFollowUp, true);
  assert.match(res.filteredContext, /Postgres expense tracker API with Prisma/);
});

test('drops completely unrelated non-directive history', () => {
  const history = 'User: Give me 5 vegetarian dinner recipes with paneer.\n\nAssistant: Here are 5 quick paneer dinner ideas.';
  const draft = 'Write a polite email to my manager asking for Friday off to handle a family appointment.';
  const res = filterConversationContext({
    draft,
    rawContext: history,
    hint: classifyPrompt(draft),
  });
  assert.equal(res.usedContext, false);
  assert.equal(res.filteredContext, '');
  assert.equal(res.droppedTurns, 2);
});
