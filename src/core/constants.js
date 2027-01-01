/**
 * Shared constants for PromptRefine (Manifest V3, zero-backend personal utility).
 * Model IDs and endpoints verified against official provider documentation (Dec 2026).
 */

export const SUPPORTED_PLATFORMS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    hosts: ['gemini.google.com'],
    urlPattern: 'https://gemini.google.com/*',
  },
  {
    id: 'chatgpt',
    name: 'ChatGPT',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    urlPattern: 'https://chatgpt.com/*',
  },
  {
    id: 'claude',
    name: 'Claude',
    hosts: ['claude.ai'],
    urlPattern: 'https://claude.ai/*',
  },
  {
    id: 'grok',
    name: 'Grok',
    hosts: ['grok.com'],
    urlPattern: 'https://grok.com/*',
  },
];

export const PROVIDERS = {
  groq: {
    id: 'groq',
    name: 'Groq',
    tierLabel: 'Free tier (no card required)',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    docsUrl: 'https://console.groq.com/keys',
    keyPrefix: 'gsk_',
    defaultModel: 'openai/gpt-oss-20b',
    models: [
      {
        id: 'openai/gpt-oss-20b',
        label: 'GPT-OSS 20B (Fast, Recommended Free)',
        isReasoning: true,
      },
      {
        id: 'openai/gpt-oss-120b',
        label: 'GPT-OSS 120B (Best Depth & Blueprints, Free)',
        isReasoning: true,
      },
    ],
    privacyNote:
      'Prompts are sent directly from your browser service worker to Groq (api.groq.com). Do not include passwords or secrets.',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini API',
    tierLabel: 'Free tier (Google AI Studio)',
    endpointBase: 'https://generativelanguage.googleapis.com/v1beta/models',
    docsUrl: 'https://aistudio.google.com/apikey',
    keyPrefix: 'AIza',
    defaultModel: 'gemini-3.5-flash-lite',
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash-Lite (Fast, Default)',
        isReasoning: false,
      },
      {
        id: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash (Stronger, Stricter Free Cap)',
        isReasoning: true,
      },
    ],
    privacyNote:
      'Prompts are sent directly to Google AI Studio (generativelanguage.googleapis.com). On the free tier, Google may use prompts to improve its products.',
  },
  sarvam: {
    id: 'sarvam',
    name: 'Sarvam AI',
    tierLabel: '₹100 free signup credits (not recurring)',
    endpoint: 'https://api.sarvam.ai/v2/chat/completions',
    docsUrl: 'https://dashboard.sarvam.ai',
    keyPrefix: 'sk_',
    defaultModel: 'sarvam-105b',
    models: [
      {
        id: 'sarvam-105b',
        label: 'Sarvam 105B (128K context, Indian langs)',
        isReasoning: false,
      },
    ],
    privacyNote:
      'Prompts are sent directly to Sarvam AI (api.sarvam.ai). Uses one-time ₹100 signup credits; stops with HTTP 402 once exhausted.',
  },
};

export const DEFAULT_SETTINGS = {
  provider: 'groq',
  models: {
    groq: 'openai/gpt-oss-20b',
    gemini: 'gemini-3.5-flash-lite',
    sarvam: 'sarvam-105b',
  },
  targetMode: 'auto', // 'auto' | 'standard' | 'reasoning'
  verbosity: 'detailed', // 'quick' | 'detailed' | 'engineering' (legacy 'concise' | 'balanced' | 'blueprint' supported)
  allowClarification: true,
  includeThreadContext: true,
  detectSecrets: true,
  showFloatingButton: true,
  sessionOnlyKeys: false, // false = chrome.storage.local (persists); true = chrome.storage.session (RAM-only, cleared on exit)
  personalContext: '',
  requestTimeoutMs: 25000,
};

export const LIMITS = {
  MIN_DRAFT_LENGTH: 4,
  MAX_DRAFT_LENGTH: 15000,
  MAX_PERSONAL_CONTEXT_LENGTH: 800,
  MAX_THREAD_CONTEXT_LENGTH: 2800,
  MAX_CLARIFYING_QUESTIONS: 3,
  MAX_CLARIFICATION_QUESTION_LENGTH: 180,
  MAX_CLARIFICATION_ANSWER_LENGTH: 240,
  MAX_OPTIONS_PER_QUESTION: 4,
  MAX_API_KEY_LENGTH: 512,
  MIN_REQUEST_INTERVAL_MS: 800,
  MAX_REQUESTS_PER_MINUTE: 12,
  SECRET_BYPASS_TTL_MS: 120000,
};

export const MESSAGE_TYPES = {
  REFINE_PROMPT: 'PROMPTREFINE_REFINE',
  TEST_CONNECTION: 'PROMPTREFINE_TEST_CONNECTION',
  GET_STATUS: 'PROMPTREFINE_GET_STATUS',
  TRIGGER_FROM_COMMAND: 'PROMPTREFINE_TRIGGER',
  OPEN_OPTIONS: 'PROMPTREFINE_OPEN_OPTIONS',
  GET_PUBLIC_SETTINGS: 'PROMPTREFINE_GET_PUBLIC_SETTINGS',
};
