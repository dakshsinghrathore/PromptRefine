/**
 * Google Gemini Developer API provider (REST v1beta).
 * Verified against ai.google.dev (Dec 2026):
 * - Endpoint: https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 * - Auth header: x-goog-api-key (preferred over query string so keys never appear in URLs)
 * - Default model: gemini-3.5-flash-lite (gemini-2.5-flash deprecated)
 */

import { PROVIDERS } from '../constants.js';
import { ERROR_CODES, PromptRefineError, mapHttpError } from '../errors.js';
import { getModeConfig } from '../mode-config.js';

const META = PROVIDERS.gemini;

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
  const profile = getModeConfig(mode || (deepMode ? 'engineering' : 'detailed')).gemini;
  const url = `${META.endpointBase}/${encodeURIComponent(model)}:generateContent`;

  const generationConfig = {
    temperature: profile.temperature,
    maxOutputTokens: profile.maxOutputTokens,
    responseMimeType: 'application/json',
  };
  if (jsonSchema) {
    generationConfig.responseSchema = jsonSchema;
  }

  const body = {
    system_instruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userMessage }],
      },
    ],
    generationConfig,
  };

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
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
  const parts = data?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text)
        .join('')
    : '';

  if (!text.trim()) {
    throw new PromptRefineError(
      ERROR_CODES.INVALID_RESPONSE,
      `${META.name} returned an empty response. Try again or switch models.`,
      { provider: META.name }
    );
  }
  return text;
}

export async function testConnection({ apiKey, model = META.defaultModel, timeoutMs = 12000, fetchImpl = globalThis.fetch }) {
  const startedAt = Date.now();
  const url = `${META.endpointBase}/${encodeURIComponent(model)}:generateContent`;

  const response = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
        generationConfig: { maxOutputTokens: 16, temperature: 0 },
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
    return parsed?.error?.message || raw;
  } catch {
    return raw;
  }
}
