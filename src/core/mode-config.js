/**
 * Canonical refinement modes and provider tuning profiles for PromptRefine.
 * Backward-compatible with legacy `verbosity` values ('concise' | 'balanced' | 'detailed' | 'blueprint').
 *
 * Designed specifically to maximize GPT-OSS 20B on Groq's free tier (8,000 TPM) without
 * blindly inflating token consumption or reasoning effort.
 */

export const REFINEMENT_MODES = {
  quick: {
    id: 'quick',
    label: 'Quick',
    hint: 'Fast, tight upgrade for simple tasks',
    groq: {
      gptOssReasoningEffort: 'low',
      gptOssMaxTokens: 960,
      standardMaxTokens: 650,
      temperature: 0.15,
    },
    gemini: {
      maxOutputTokens: 900,
      temperature: 0.15,
    },
    sarvam: {
      maxTokens: 900,
      temperature: 0.15,
    },
    timeoutMs: 18000,
  },
  detailed: {
    id: 'detailed',
    label: 'Detailed',
    hint: 'Context-aware, structured instructions',
    groq: {
      gptOssReasoningEffort: 'low',
      gptOssMaxTokens: 2048,
      standardMaxTokens: 1300,
      temperature: 0.22,
    },
    gemini: {
      maxOutputTokens: 2048,
      temperature: 0.22,
    },
    sarvam: {
      maxTokens: 1800,
      temperature: 0.22,
    },
    timeoutMs: 25000,
  },
  engineering: {
    id: 'engineering',
    label: 'Engineering',
    hint: 'Phased, verification-ready blueprints',
    groq: {
      gptOssReasoningEffort: 'medium',
      gptOssMaxTokens: 3600,
      standardMaxTokens: 2500,
      temperature: 0.2,
    },
    gemini: {
      maxOutputTokens: 3800,
      temperature: 0.2,
    },
    sarvam: {
      maxTokens: 3200,
      temperature: 0.2,
    },
    timeoutMs: 40000,
  },
};

export const LEGACY_MODE_MAP = {
  concise: 'quick',
  balanced: 'detailed',
  detailed: 'detailed',
  blueprint: 'engineering',
  quick: 'quick',
  engineering: 'engineering',
};

/**
 * Normalizes any new or legacy mode/verbosity identifier into 'quick' | 'detailed' | 'engineering'.
 */
export function normalizeRefinementMode(value, fallback = 'detailed') {
  if (typeof value === 'string') {
    const key = value.trim().toLowerCase();
    if (LEGACY_MODE_MAP[key]) return LEGACY_MODE_MAP[key];
  }
  return REFINEMENT_MODES[fallback] ? fallback : 'detailed';
}

export function getModeConfig(value) {
  return REFINEMENT_MODES[normalizeRefinementMode(value)] || REFINEMENT_MODES.detailed;
}

/**
 * Lightweight token estimator (~4 chars/token English heuristic).
 * Used strictly for local token-efficiency checks and benchmark comparisons.
 */
export function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.ceil(text.length / 4);
}
