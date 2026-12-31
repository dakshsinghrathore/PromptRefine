/**
 * Sarvam AI provider (v2 OpenAI-compatible chat completions).
 * Verified against docs.sarvam.ai (Dec 2026):
 * - Endpoint: https://api.sarvam.ai/v2/chat/completions
 * - Auth header: api-subscription-key (recommended)
 * - Free offering: ₹100 one-time signup credits (NOT a recurring free tier; HTTP 402 when exhausted).
 */

import { PROVIDERS } from '../constants.js';
import { ERROR_CODES, PromptRefineError, mapHttpError } from '../errors.js';
import { getModeConfig } from '../mode-config.js';

const META = PROVIDERS.sarvam;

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
  mode = null,
  deepMode = false,
  timeoutMs = 25000,
  fetchImpl = globalThis.fetch,
}) {
  const profile = getModeConfig(mode || (deepMode ? 'engineering' : 'detailed')).sarvam;
  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    temperature: profile.temperature,
    max_tokens: profile.maxTokens,
  };

  const response = await fetchWithTimeout(
    META.endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
      },
      body: JSON.stringify(body),
    },
    timeoutMs,
    fetchImpl
  );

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
      `${META.name} returned an empty response. Try again or switch providers.`,
      { provider: META.name }
    );
  }
  return content;
}

export async function testConnection({ apiKey, model = META.defaultModel, timeoutMs = 12000, fetchImpl = globalThis.fetch }) {
  const startedAt = Date.now();
  const response = await fetchWithTimeout(
    META.endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'Reply with OK' }],
        max_tokens: 16,
        temperature: 0,
      }),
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
    return parsed?.error?.message || parsed?.message || raw;
  } catch {
    return raw;
  }
}
