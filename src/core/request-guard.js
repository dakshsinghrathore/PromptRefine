/**
 * Lightweight local security & quota guards shared by the MV3 service worker and refinement engine.
 * Zero external dependencies.
 */

import { LIMITS, PROVIDERS, SUPPORTED_PLATFORMS } from './constants.js';

const ALLOWED_PLATFORMS = new Set([
  'AI assistant',
  ...SUPPORTED_PLATFORMS.map((p) => p.name),
]);

/**
 * Allow-lists platform names before they enter the privileged system prompt.
 */
export function sanitizePlatformName(raw) {
  if (typeof raw !== 'string') return 'AI assistant';
  const trimmed = raw.trim();
  return ALLOWED_PLATFORMS.has(trimmed) ? trimmed : 'AI assistant';
}

/**
 * Validates provider IDs safely against own properties only (blocks prototype keys like "constructor").
 */
export function isValidProviderId(providerId) {
  return typeof providerId === 'string' && Object.hasOwn(PROVIDERS, providerId);
}

/**
 * Validates a model ID against the selected provider's configured model allow-list.
 */
export function isValidModelForProvider(providerId, modelId) {
  if (!isValidProviderId(providerId) || typeof modelId !== 'string') return false;
  return PROVIDERS[providerId].models.some((m) => m.id === modelId);
}

/**
 * Bounds clarificationAnswers count and string lengths to prevent TPM/context flooding.
 */
export function sanitizeClarificationAnswers(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned = raw
    .filter((item) => item && (typeof item.question === 'string' || typeof item.answer === 'string'))
    .slice(0, LIMITS.MAX_CLARIFYING_QUESTIONS)
    .map((item) => ({
      question: typeof item.question === 'string' ? item.question.trim().slice(0, LIMITS.MAX_CLARIFICATION_QUESTION_LENGTH) : '',
      answer: typeof item.answer === 'string' ? item.answer.trim().slice(0, LIMITS.MAX_CLARIFICATION_ANSWER_LENGTH) : '',
    }))
    .filter((item) => item.question || item.answer);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Evaluates a cross-tab sliding-window rate limit (pure function for easy testing).
 */
export function checkSlidingWindowRate(
  timestamps = [],
  now = Date.now(),
  { maxRequests = LIMITS.MAX_REQUESTS_PER_MINUTE, windowMs = 60000 } = {}
) {
  const cutoff = now - windowMs;
  const active = Array.isArray(timestamps) ? timestamps.filter((t) => typeof t === 'number' && t > cutoff) : [];

  if (active.length >= maxRequests) {
    const oldest = active[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    return { allowed: false, timestamps: active, retryAfterSec };
  }
  active.push(now);
  return { allowed: true, timestamps: active, retryAfterSec: 0 };
}

/**
 * Generates a short-lived cryptographic nonce for one-time Secret Guard bypass confirmation.
 */
export function generateBypassToken() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Single-use per-tab bypass token store (never accepts forged/expired/replayed tokens).
 */
export function createBypassTokenStore({ ttlMs = LIMITS.SECRET_BYPASS_TTL_MS } = {}) {
  const map = new Map();

  return {
    issue(tabKey, now = Date.now()) {
      const token = generateBypassToken();
      map.set(tabKey, { token, expiresAt: now + ttlMs });
      return token;
    },
    consume(tabKey, token, now = Date.now()) {
      const entry = map.get(tabKey);
      map.delete(tabKey); // Single-use: always invalidate on attempt
      if (!entry || typeof token !== 'string' || !token) return false;
      if (now > entry.expiresAt) return false;
      return entry.token === token;
    },
    delete(tabKey) {
      map.delete(tabKey);
    },
  };
}
