import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSystemPrompt,
  extractJsonObject,
  parseRefinementResponse,
  refinePrompt,
} from '../src/core/refinement-engine.js';
import { DEFAULT_SETTINGS } from '../src/core/constants.js';
import { ERROR_CODES } from '../src/core/errors.js';

test('buildSystemPrompt adapts instructions for reasoning mode and clarification off', () => {
  const reasoning = buildSystemPrompt({
    targetPlatform: 'Claude',
    targetMode: 'reasoning',
    verbosity: 'quick',
    allowClarification: false,
  });
  assert.match(reasoning, /optimizing drafts for Claude/);
  assert.match(reasoning, /omit "think step by step"/i);
  assert.match(reasoning, /Clarify=OFF/);
  assert.match(reasoning, /NEVER answer the user/);
});

test('blueprint/engineering mode injects task-specific multi-stage playbook while forbidding hallucination', () => {
  const dsaPrompt = buildSystemPrompt({
    targetPlatform: 'ChatGPT',
    targetMode: 'auto',
    verbosity: 'blueprint',
    allowClarification: false,
    taskGroup: 'learning_education',
    taskCategory: 'dsa',
  });
  assert.match(dsaPrompt, /MODE=ENGINEERING/);
  assert.match(dsaPrompt, /Foundations from Scratch/);
  assert.match(dsaPrompt, /Begin with Stage 1 only/);
  assert.match(dsaPrompt, /NEVER invent facts, stacks, frameworks, prior knowledge/);

  const archPrompt = buildSystemPrompt({
    targetPlatform: 'Gemini',
    targetMode: 'auto',
    verbosity: 'engineering',
    allowClarification: false,
    taskGroup: 'software_development',
    taskCategory: 'software_architecture',
  });
  assert.match(archPrompt, /Architecture & Data Flow/);
  assert.match(archPrompt, /Definition of Done/);

  const quickPrompt = buildSystemPrompt({
    targetPlatform: 'ChatGPT',
    targetMode: 'auto',
    verbosity: 'quick',
    allowClarification: false,
    taskGroup: 'writing_communication',
    taskCategory: 'email',
  });
  assert.match(quickPrompt, /MODE=QUICK/);
  assert.equal(quickPrompt.includes('PLAYBOOK:'), false, 'Quick mode must stay token-lean');
});

test('refinePrompt forwards verbosityOverride=blueprint/engineering as medium effort + 3600 tokens', async () => {
  let capturedBody = null;
  const res = await refinePrompt({
    draft: 'teach me graphs from scratch using leetcode find center of star graph',
    platformName: 'ChatGPT',
    settings: { ...DEFAULT_SETTINGS, provider: 'groq', allowClarification: false },
    apiKey: 'gsk_test_key',
    verbosityOverride: 'blueprint',
    fetchImpl: async (_url, options) => {
      capturedBody = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  action: 'refine',
                  category: 'dsa',
                  reason: 'Structured 7-stage DSA lesson blueprint',
                  refined_prompt: '## Stage 1: Foundations\nLearn graphs using Find Center of Star Graph.\n## Stage 2: Dry Run\nTrace examples.',
                  clarifying_questions: [],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  assert.equal(res.isBlueprint, true);
  assert.equal(res.mode, 'engineering');
  assert.equal(capturedBody.max_completion_tokens, 3600);
  assert.equal(capturedBody.reasoning_effort, 'medium');
  assert.equal(capturedBody.temperature, 0.2);
  assert.match(capturedBody.messages[0].content, /MODE=ENGINEERING/);
  assert.ok(res.usage.inputTokens > 0);
});

test('extractJsonObject strips <think> tags, fences, and surrounding text', () => {
  const raw = '<think>Analyzing intent...</think>\n```json\n{"action":"no_op","category":"general","reason":"Clear","refined_prompt":"","clarifying_questions":[]}\n```';
  const obj = extractJsonObject(raw);
  assert.equal(obj.action, 'no_op');

  const noisy = 'Here is the result: {"action":"refine","category":"coding","reason":"ok","refined_prompt":"Write x","clarifying_questions":[]} Thanks!';
  const obj2 = extractJsonObject(noisy);
  assert.equal(obj2.refined_prompt, 'Write x');
});

test('parseRefinementResponse validates strictly and caps clarifying questions', () => {
  const validClarify = JSON.stringify({
    action: 'clarify',
    category: 'debugging',
    reason: 'Missing stack info',
    refined_prompt: '',
    clarifying_questions: [
      { question: 'Q1?', options: ['A', 'B', 'C', 'D', 'E'] },
      { question: 'Q2?', options: ['1', '2'] },
      { question: 'Q3?', options: ['X', 'Y'] },
      { question: 'Q4?', options: ['Z'] },
    ],
  });
  const parsed = parseRefinementResponse(validClarify, 'Groq');
  assert.equal(parsed.action, 'clarify');
  assert.equal(parsed.clarifyingQuestions.length, 3);
  assert.equal(parsed.clarifyingQuestions[0].options.length, 4);

  // Reject empty refined_prompt
  assert.throws(
    () =>
      parseRefinementResponse(
        JSON.stringify({ action: 'refine', category: 'coding', reason: '', refined_prompt: '  ', clarifying_questions: [] }),
        'Groq'
      ),
    (err) => err.code === ERROR_CODES.INVALID_RESPONSE
  );

  // Reject plain text non-JSON
  assert.throws(() => parseRefinementResponse('Sure! Here is a better prompt: ...', 'Groq'), (err) => err.code === ERROR_CODES.INVALID_RESPONSE);
});

test('refinePrompt short-circuits empty, too-long, trivial, and missing-key cases', async () => {
  await assert.rejects(
    () => refinePrompt({ draft: '   ', settings: DEFAULT_SETTINGS, apiKey: 'gsk_123' }),
    (err) => err.code === ERROR_CODES.EMPTY_PROMPT
  );

  await assert.rejects(
    () => refinePrompt({ draft: 'a'.repeat(16000), settings: DEFAULT_SETTINGS, apiKey: 'gsk_123' }),
    (err) => err.code === ERROR_CODES.TOO_LONG
  );

  const trivial = await refinePrompt({ draft: 'thanks!', settings: DEFAULT_SETTINGS, apiKey: '' });
  assert.equal(trivial.action, 'no_op');

  await assert.rejects(
    () => refinePrompt({ draft: 'fix my react state bug in useEffect', settings: DEFAULT_SETTINGS, apiKey: '' }),
    (err) => err.code === ERROR_CODES.NO_API_KEY
  );
});

test('refinePrompt scrubs secrets in threadContext, disables blocking clarify on follow-ups, and strips Other chip', async () => {
  const leaked = 'gsk_' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
  let capturedSysMsg = '';
  let capturedUserMsg = '';

  const res = await refinePrompt({
    draft: 'ok can you give me the code in cpp so that i can paste it right away in my leetcode',
    platformName: 'Google Gemini',
    settings: { ...DEFAULT_SETTINGS, provider: 'groq', includeThreadContext: true, allowClarification: true },
    apiKey: 'gsk_provider_key',
    threadContext: `User: Explain Find Center of Star Graph\nAssistant: Example key ${leaked}`,
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      capturedSysMsg = body.messages[0].content;
      capturedUserMsg = body.messages[1].content;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  action: 'refine',
                  category: 'dsa',
                  reason: 'Resolved against active Star Graph thread.',
                  refined_prompt: 'Provide a LeetCode-ready C++ Solution for Find Center of Star Graph.',
                  clarifying_questions: [],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  assert.equal(capturedUserMsg.includes(leaked), false, 'Secret inside thread context must be redacted');
  assert.match(capturedUserMsg, /<conversation_context>/);
  assert.match(capturedUserMsg, /Find Center of Star Graph/);
  assert.match(capturedSysMsg, /Clarify=OFF/, 'Follow-up in active thread must not trigger blocking Clarify');
  assert.equal(res.action, 'refine');
});

test('parseRefinementResponse strips redundant Other chip when real options exist', () => {
  const parsed = parseRefinementResponse(
    JSON.stringify({
      action: 'clarify',
      category: 'dsa',
      reason: 'Pick output style.',
      refined_prompt: '',
      clarifying_questions: [{ question: 'Style?', options: ['Line-by-line', 'Minimal', 'Other'] }],
    }),
    'Groq'
  );
  assert.deepEqual(parsed.clarifyingQuestions[0].options, ['Line-by-line', 'Minimal']);
});

test('refinePrompt masks secrets before fetch and restores them locally after response', async () => {
  const fakeKey = 'gsk_' + 'X1y2Z3a4B5c6D7e8F9g0H1i2';
  let sentBody = '';

  const res = await refinePrompt({
    draft: `Why is my call failing with key ${fakeKey}?`,
    platformName: 'ChatGPT',
    settings: { ...DEFAULT_SETTINGS, provider: 'groq' },
    apiKey: 'gsk_provider_key_test',
    maskSecrets: true,
    fetchImpl: async (_url, options) => {
      sentBody = options.body;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  action: 'refine',
                  category: 'debugging',
                  reason: 'Structured debug request',
                  refined_prompt: 'Diagnose why the API request using [REDACTED_SECRET_1] is failing. Identify the likely root cause and minimal fix.',
                  clarifying_questions: [],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  assert.equal(sentBody.includes(fakeKey), false, 'Secret must NOT be transmitted to provider');
  assert.equal(res.redactedCount, 1);
  assert.ok(res.refinedPrompt.includes(fakeKey), 'Secret must be restored locally in draft');
});
