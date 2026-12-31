/**
 * Groq API provider (OpenAI-compatible REST endpoint).
 * Verified against console.groq.com/docs (Dec 2026):
 * - Endpoint: https://api.groq.com/openai/v1/chat/completions
 * - Free tier models: openai/gpt-oss-20b, openai/gpt-oss-120b, llama-3.1-8b-instant
 * - GPT-OSS models support reasoning_effort ('low'|'medium'|'high'), reasoning_format, max_completion_tokens
 */

import { PROVIDERS } from '../constants.js';
import { ERROR_CODES, PromptRefineError, mapHttpError } from '../errors.js';
import { getModeConfig } from '../mode-config.js';

const META = PROVIDERS.groq;

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new PromptRefineError(
        ERROR_CODES.TIMEOUT,
        `${META.name} request timed out after ${Math.round(timeoutMs / 1000)}s. Your draft is safe—try again.`,
        { provider: META.name, cause: err }
      );
    }
    throw new PromptRefineError(
      ERROR_CODES.NETWORK_ERROR,
      `Could not reach ${META.name}. Check your internet connection.`,
      { provider: META.name, cause: err }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function complete({
  apiKey,
  model = META.defaultModel,
  systemPrompt,
  userMessage,
  jsonSchema,
  mode = null,
  deepMode = false,
  timeoutMs = 25000,
  fetchImpl = globalThis.fetch,
}) {
  const resolvedMode = mode || (deepMode ? 'engineering' : 'detailed');
  const profile = getModeConfig(resolvedMode).groq;
  const isGptOss = model.startsWith('openai/gpt-oss-');
  const maxCompletionTokens = isGptOss ? profile.gptOssMaxTokens : profile.standardMaxTokens;

  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    temperature: profile.temperature,
    max_completion_tokens: maxCompletionTokens,
    response_format: jsonSchema
      ? {
          type: 'json_schema',
          json_schema: {
            name: 'prompt_refinement',
            strict: true,
            schema: jsonSchema,
          },
        }
      : { type: 'json_object' },
  };

  if (isGptOss) {
    body.reasoning_effort = profile.gptOssReasoningEffort;
    body.reasoning_format = 'hidden';
  }

  let response = await fetchWithTimeout(
    META.endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl
  );

  // If a model rejects strict json_schema (e.g., preview/older model), fall back once to json_object
  if (response.status === 400 && jsonSchema) {
    const errText = await response.text().catch(() => '');
    if (/json_schema|response_format|strict/i.test(errText)) {
      const fallbackBody = {
        ...body,
        response_format: { type: 'json_object' },
      };
      response = await fetchWithTimeout(
        META.endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(fallbackBody),
        },
        timeoutMs,
        fetchImpl
      );
    } else {
      throw mapHttpError(response.status, META.name, extractApiErrorMessage(errText), response.headers?.get?.('retry-after'));
    }
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw mapHttpError(
      response.status,
      META.name,
      extractApiErrorMessage(errText),
      response.headers?.get?.('retry-after')
    );
  }

  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new PromptRefineError(
      ERROR_CODES.INVALID_RESPONSE,
      `${META.name} returned an empty response. Try again or switch models.`,
      { provider: META.name }
    );
  }
  return content;
}

export async function testConnection({ apiKey, model = META.defaultModel, timeoutMs = 12000, fetchImpl = globalThis.fetch }) {
  const startedAt = Date.now();
  const body = {
    model,
    messages: [{ role: 'user', content: 'Reply with OK' }],
    max_completion_tokens: model.startsWith('openai/gpt-oss-') ? 128 : 16,
    temperature: 0,
  };
  if (model.startsWith('openai/gpt-oss-')) {
    body.reasoning_effort = 'low';
    body.reasoning_format = 'hidden';
  }

  const response = await fetchWithTimeout(
    META.endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw mapHttpError(response.status, META.name, extractApiErrorMessage(errText), response.headers?.get?.('retry-after'));
  }
  return { ok: true, model, latencyMs: Date.now() - startedAt };
}

function extractApiErrorMessage(raw) {
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    return parsed?.error?.message || raw;
  } catch {
    return raw;
  }
}
