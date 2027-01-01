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
  assert.match(reasoning, /draft prompt for Claude/);
  assert.match(reasoning, /omit "think step by step"/i);
  assert.match(reasoning, /Clarify=OFF/);
  assert.match(reasoning, /NEVER answer the user/);
});

test('blueprint/engineering mode respects explicit teaching asks while forbidding hallucination and playbook leakage', () => {
  const dsaPrompt = buildSystemPrompt({
    targetPlatform: 'ChatGPT',
    targetMode: 'auto',
    verbosity: 'blueprint',
    allowClarification: false,
    taskGroup: 'learning_education',
    taskCategory: 'dsa',
    effectiveDepth: 'deep',
    requestsStructuredTeaching: true,
  });
  assert.match(dsaPrompt, /DEPTH=DEEP/);
  assert.match(dsaPrompt, /explicitly requested progressive\/from-scratch teaching/i);
  assert.match(dsaPrompt, /NEVER invent facts, stacks, frameworks, prior knowledge/);
  assert.match(dsaPrompt, /NEVER add unrequested stage gating/i);

  const archPrompt = buildSystemPrompt({
    targetPlatform: 'Gemini',
    targetMode: 'auto',
    verbosity: 'engineering',
    allowClarification: false,
    taskGroup: 'software_development',
    taskCategory: 'software_architecture',
    effectiveDepth: 'deep',
  });
  assert.match(archPrompt, /architecture & data flow/i);
  assert.match(archPrompt, /verification criteria/i);

  const quickPrompt = buildSystemPrompt({
    targetPlatform: 'ChatGPT',
    targetMode: 'auto',
    verbosity: 'quick',
    allowClarification: false,
    taskGroup: 'writing_communication',
    taskCategory: 'email',
    effectiveDepth: 'light',
  });
  assert.match(quickPrompt, /DEPTH=LIGHT/);
  assert.equal(quickPrompt.includes('TASK GUIDANCE:'), false, 'Light depth must stay token-lean');
});

test('LeetCode conversational opinion question stays LIGHT even in Engineering mode with Star Graph history', async () => {
  const leetcodeOpinion =
    "Do you think when solving LeetCode problems, I should always go for the brute force approach in the very beginning? And then I should go for the optimized approach? Because when I am solving a particular question on LeetCode, I just look at the constraints and try to come up with a very optimized solution where I'm thinking that if I'm using a certain STL then I might benefit. And if I'm using a certain technique, call it two-pointer sliding window or something like that, then I can make the solution much more reliable with its constraints. So I'm never thinking about the brute force approach. Am I doing correct?";

  const contaminatedHistory =
    'User: # Role: Senior DSA Instructor & Personal Coding Mentor\n## Teaching Methodology\nBegin with Stage 1 only. Do not reveal the solution or jump ahead. Use ASCII diagrams.\n\nAssistant: Stage 1: What are graphs?';

  let capturedSys = '';
  let capturedUser = '';
  let capturedBody = null;

  const res = await refinePrompt({
    draft: leetcodeOpinion,
    platformName: 'Google Gemini',
    settings: { ...DEFAULT_SETTINGS, provider: 'groq', verbosity: 'engineering', includeThreadContext: true, allowClarification: true },
    apiKey: 'gsk_test_key',
    threadContext: contaminatedHistory,
    fetchImpl: async (_url, options) => {
      capturedBody = JSON.parse(options.body);
      capturedSys = capturedBody.messages[0].content;
      capturedUser = capturedBody.messages[1].content;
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
                  category: 'conversational_question',
                  reason: 'Tightened conversational advice question without altering intent.',
                  refined_prompt:
                    'When solving LeetCode problems, should I always start with a brute-force approach before optimizing? Right now, I usually look at the constraints first and jump straight to an optimized approach—thinking about helpful STL containers or patterns like two pointers and sliding window—so I rarely consider brute force. Is this a good habit, or when is starting with brute force actually worth it? Please explain the trade-offs with practical examples.',
                  clarifying_questions: [],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  assert.equal(res.intentGroup, 'conversational');
  assert.equal(res.effectiveDepth, 'light');
  assert.equal(res.isBlueprint, false);
  assert.equal(res.contextUsed, false, 'Unrelated Star Graph teaching blueprint must be dropped');
  assert.equal(capturedUser.includes('Star Graph'), false);
  assert.equal(capturedUser.includes('<conversation_context>'), false);
  assert.match(capturedSys, /DEPTH=LIGHT/);
  assert.match(capturedSys, /Clarify=OFF/);
  assert.equal(capturedBody.reasoning_effort, 'low', 'Conversational questions must not burn medium-effort blueprint tokens');
  assert.equal(capturedBody.max_completion_tokens, 960);
  assert.equal(res.qualityScore, 100);
  assert.deepEqual(res.qualityWarnings, []);
});

test('rejects meta-instruction / playbook leakage returned by a model', async () => {
  await assert.rejects(
    () =>
      refinePrompt({
        draft: 'Do you think I should always start with brute force on LeetCode?',
        platformName: 'Google Gemini',
        settings: { ...DEFAULT_SETTINGS, provider: 'groq', allowClarification: false },
        apiKey: 'gsk_test_key',
        fetchImpl: async () => ({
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
                    reason: 'bad leak',
                    refined_prompt:
                      'You are a senior prompt architect. Your task is to answer the user’s question using the progressive teaching blueprint outlined in the playbook, but only provide Stage 1: Foundations from Scratch.',
                    clarifying_questions: [],
                  }),
                },
              },
            ],
          }),
        }),
      }),
    (err) => err.code === ERROR_CODES.INVALID_RESPONSE && /meta_instruction_leak/.test(err.message)
  );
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
  assert.match(capturedBody.messages[0].content, /DEPTH=DEEP/);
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

test('refinePrompt masks secrets inside personalContext and clarificationAnswers when maskSecrets=true', async () => {
  const profileKey = 'sk-ant-' + 'api03-AbCdEfGhIjKlMnOpQrStUvWx9999';
  const answerKey = 'hf_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz9999';
  let sentBody = '';

  const res = await refinePrompt({
    draft: 'Debug my API call timeout issue cleanly.',
    platformName: 'ChatGPT',
    settings: { ...DEFAULT_SETTINGS, provider: 'groq', personalContext: `My key is ${profileKey}` },
    apiKey: 'gsk_provider_key_test',
    clarificationAnswers: [{ question: 'Which token?', answer: answerKey }],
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
                  refined_prompt: 'Diagnose why the API call times out and identify the root cause.',
                  clarifying_questions: [],
                }),
              },
            },
          ],
        }),
      };
    },
  });

  assert.equal(sentBody.includes(profileKey), false, 'Profile secret must NOT be transmitted');
  assert.equal(sentBody.includes(answerKey), false, 'Clarification secret must NOT be transmitted');
  assert.equal(res.redactedCount, 2);
});
