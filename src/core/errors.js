/**
 * Standardized error codes and user-friendly error formatting for PromptRefine.
 */

import { redactSecrets } from './secret-guard.js';

export const ERROR_CODES = {
  EMPTY_PROMPT: 'EMPTY_PROMPT',
  TOO_LONG: 'TOO_LONG',
  NO_API_KEY: 'NO_API_KEY',
  AUTH_FAILED: 'AUTH_FAILED',
  RATE_LIMITED: 'RATE_LIMITED',
  QUOTA_EXHAUSTED: 'QUOTA_EXHAUSTED',
  NETWORK_ERROR: 'NETWORK_ERROR',
  TIMEOUT: 'TIMEOUT',
  INVALID_RESPONSE: 'INVALID_RESPONSE',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  UNSUPPORTED_SITE: 'UNSUPPORTED_SITE',
  REPLACE_FAILED: 'REPLACE_FAILED',
  DEBOUNCED: 'DEBOUNCED',
};

export class PromptRefineError extends Error {
  /**
   * @param {string} code
   * @param {string} userMessage
   * @param {{ status?: number, retryAfterSec?: number, provider?: string, cause?: unknown }} [meta]
   */
  constructor(code, userMessage, meta = {}) {
    super(userMessage);
    this.name = 'PromptRefineError';
    this.code = code;
    this.userMessage = userMessage;
    this.status = meta.status ?? null;
    this.retryAfterSec = meta.retryAfterSec ?? null;
    this.provider = meta.provider ?? null;
    if (meta.cause) this.cause = meta.cause;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.userMessage,
      status: this.status,
      retryAfterSec: this.retryAfterSec,
      provider: this.provider,
    };
  }
}

/**
 * Maps an HTTP status code from an LLM provider to a clean PromptRefineError.
 */
export function mapHttpError(status, providerName, rawDetail = '', retryAfterHeader = null) {
  const retryAfterSec = parseRetryAfter(retryAfterHeader);
  const safeDetail = sanitizeErrorDetail(rawDetail);

  if (status === 401 || status === 403) {
    return new PromptRefineError(
      ERROR_CODES.AUTH_FAILED,
      `${providerName} rejected the API key (${status}). Check your key in PromptRefine settings.`,
      { status, provider: providerName }
    );
  }
  if (status === 402) {
    return new PromptRefineError(
      ERROR_CODES.QUOTA_EXHAUSTED,
      `${providerName} credits are exhausted (HTTP 402). Switch providers or add credits.`,
      { status, provider: providerName }
    );
  }
  if (status === 429) {
    const waitHint = retryAfterSec ? ` Try again in ~${retryAfterSec}s.` : ' Please wait a moment and retry.';
    return new PromptRefineError(
      ERROR_CODES.RATE_LIMITED,
      `${providerName} rate limit reached (HTTP 429).${waitHint}`,
      { status, retryAfterSec, provider: providerName }
    );
  }
  if (status === 404) {
    return new PromptRefineError(
      ERROR_CODES.PROVIDER_ERROR,
      `${providerName} model or endpoint not found (HTTP 404). Try selecting a different model in settings.`,
      { status, provider: providerName }
    );
  }
  if (status >= 500) {
    return new PromptRefineError(
      ERROR_CODES.PROVIDER_ERROR,
      `${providerName} is temporarily unavailable (HTTP ${status}). Your draft is safe—retry shortly.`,
      { status, provider: providerName }
    );
  }
  const suffix = safeDetail ? ` (${safeDetail})` : '';
  return new PromptRefineError(
    ERROR_CODES.PROVIDER_ERROR,
    `${providerName} request failed with HTTP ${status}${suffix}.`,
    { status, provider: providerName }
  );
}

function parseRetryAfter(headerValue) {
  if (!headerValue) return null;
  const num = Number(headerValue);
  if (Number.isFinite(num) && num > 0 && num <= 3600) {
    return Math.ceil(num);
  }
  return null;
}

/**
 * Strips anything that could look like an API key or secret from error text before displaying it.
 */
export function sanitizeErrorDetail(text) {
  if (!text || typeof text !== 'string') return '';
  return redactSecrets(text)
    .sanitizedText
    .replace(/\b(gsk_|sk-|AIza|ghp_|AKIA|hf_|xai-|npm_)[A-Za-z0-9_\-]{6,}\b/g, '[REDACTED_KEY]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}
