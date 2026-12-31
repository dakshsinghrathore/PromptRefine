import test from 'node:test';
import assert from 'node:assert/strict';
import * as groq from '../src/core/providers/groq.js';
import * as gemini from '../src/core/providers/gemini.js';
import * as sarvam from '../src/core/providers/sarvam.js';
import { ERROR_CODES } from '../src/core/errors.js';

function mockJsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

test('Groq sends gpt-oss reasoning params and Authorization Bearer header', async () => {
  let capturedUrl = '';
  let capturedOptions = null;

  const content = await groq.complete({
    apiKey: 'gsk_test1234567890',
    model: 'openai/gpt-oss-20b',
    systemPrompt: 'sys',
    userMessage: 'usr',
    jsonSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    fetchImpl: async (url, options) => {
      capturedUrl = url;
      capturedOptions = options;
      return mockJsonResponse(200, { choices: [{ message: { content: '{"action":"no_op"}' } }] });
    },
  });

  assert.equal(content, '{"action":"no_op"}');
  assert.equal(capturedUrl, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(capturedOptions.headers.Authorization, 'Bearer gsk_test1234567890');
  const parsed = JSON.parse(capturedOptions.body);
  assert.equal(parsed.reasoning_effort, 'low');
  assert.equal(parsed.reasoning_format, 'hidden');
  assert.equal(parsed.max_completion_tokens, 2048);
  assert.equal(parsed.response_format.type, 'json_schema');
});

test('Groq falls back to json_object when strict json_schema returns 400', async () => {
  const calls = [];
  const content = await groq.complete({
    apiKey: 'gsk_test1234567890',
    model: 'llama-3.1-8b-instant',
    systemPrompt: 'sys',
    userMessage: 'usr',
    jsonSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body.response_format.type);
      if (calls.length === 1) {
        return mockJsonResponse(400, { error: { message: 'json_schema not supported' } });
      }
      return mockJsonResponse(200, { choices: [{ message: { content: '{"ok":true}' } }] });
    },
  });

  assert.deepEqual(calls, ['json_schema', 'json_object']);
  assert.equal(content, '{"ok":true}');
});

test('Groq maps 401 and 429 errors cleanly without leaking API key', async () => {
  await assert.rejects(
    () =>
      groq.complete({
        apiKey: 'gsk_secretvalue999999',
        systemPrompt: 'sys',
        userMessage: 'usr',
        fetchImpl: async () => mockJsonResponse(401, { error: { message: 'Invalid API key' } }),
      }),
    (err) => err.code === ERROR_CODES.AUTH_FAILED && !err.message.includes('gsk_secretvalue')
  );

  await assert.rejects(
    () =>
      groq.complete({
        apiKey: 'gsk_test',
        systemPrompt: 'sys',
        userMessage: 'usr',
        fetchImpl: async () =>
          mockJsonResponse(429, { error: { message: 'Rate limit exceeded' } }, { 'retry-after': '12' }),
      }),
    (err) => err.code === ERROR_CODES.RATE_LIMITED && err.retryAfterSec === 12
  );
});

test('Gemini sends x-goog-api-key header (never query param) and skips thought parts', async () => {
  let capturedUrl = '';
  let capturedHeaders = null;

  const content = await gemini.complete({
    apiKey: 'AIza_testkey123456',
    model: 'gemini-3.5-flash-lite',
    systemPrompt: 'sys',
    userMessage: 'usr',
    jsonSchema: { type: 'OBJECT', properties: {}, required: [] },
    fetchImpl: async (url, options) => {
      capturedUrl = url;
      capturedHeaders = options.headers;
      return mockJsonResponse(200, {
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'internal reasoning' },
                { text: '{"action":"no_op"}' },
              ],
            },
          },
        ],
      });
    },
  });

  assert.equal(capturedUrl.includes('key='), false, 'API key must not be in URL query string');
  assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(capturedHeaders['x-goog-api-key'], 'AIza_testkey123456');
  assert.equal(content, '{"action":"no_op"}');
});

test('Sarvam uses api-subscription-key and maps HTTP 402 quota exhaustion', async () => {
  let capturedHeaders = null;
  await assert.rejects(
    () =>
      sarvam.complete({
        apiKey: 'sk_sarvam_test',
        model: 'sarvam-105b',
        systemPrompt: 'sys',
        userMessage: 'usr',
        fetchImpl: async (_url, options) => {
          capturedHeaders = options.headers;
          return mockJsonResponse(402, { error: { message: 'Insufficient credits' } });
        },
      }),
    (err) => err.code === ERROR_CODES.QUOTA_EXHAUSTED
  );
  assert.equal(capturedHeaders['api-subscription-key'], 'sk_sarvam_test');
});

test('Provider handles network failures and timeouts gracefully', async () => {
  await assert.rejects(
    () =>
      groq.complete({
        apiKey: 'gsk_test',
        systemPrompt: 'sys',
        userMessage: 'usr',
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        },
      }),
    (err) => err.code === ERROR_CODES.NETWORK_ERROR
  );

  await assert.rejects(
    () =>
      groq.complete({
        apiKey: 'gsk_test',
        systemPrompt: 'sys',
        userMessage: 'usr',
        timeoutMs: 20,
        fetchImpl: (_url, options) =>
          new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => {
              const e = new Error('Aborted');
              e.name = 'AbortError';
              reject(e);
            });
          }),
      }),
    (err) => err.code === ERROR_CODES.TIMEOUT
  );
});
