/**
 * Local storage helpers wrapping chrome.storage.local.
 * Security note: chrome.storage.local is isolated from webpage scripts, NOT encrypted at rest
 * against local OS users or malicious extensions. Keys are stored locally only and never synced.
 */

import { DEFAULT_SETTINGS, PROVIDERS } from './constants.js';
import { normalizeRefinementMode } from './mode-config.js';

const STORAGE_KEYS = {
  SETTINGS: 'promptrefine_settings',
  API_KEYS: 'promptrefine_api_keys',
};

function getChromeStorage() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return chrome.storage.local;
  }
  return null;
}

function normalizeModels(savedModels = {}) {
  let migrated = false;
  const models = {
    ...DEFAULT_SETTINGS.models,
    ...savedModels,
  };

  for (const [providerId, meta] of Object.entries(PROVIDERS)) {
    const validIds = new Set(meta.models.map((m) => m.id));
    if (!validIds.has(models[providerId])) {
      models[providerId] = meta.defaultModel;
      migrated = true;
    }
  }
  return { models, migrated };
}

export async function getSettings() {
  const storage = getChromeStorage();
  if (!storage) return structuredClone(DEFAULT_SETTINGS);

  const data = await storage.get(STORAGE_KEYS.SETTINGS);
  const saved = data[STORAGE_KEYS.SETTINGS] || {};
  const { models, migrated } = normalizeModels(saved.models || {});
  const next = {
    ...DEFAULT_SETTINGS,
    ...saved,
    verbosity: normalizeRefinementMode(saved.verbosity, DEFAULT_SETTINGS.verbosity),
    models,
  };

  // Persist retired-model migrations (e.g., llama-3.1-8b-instant -> openai/gpt-oss-20b)
  if (migrated && saved.models) {
    await storage.set({ [STORAGE_KEYS.SETTINGS]: next });
  }
  return next;
}

export async function saveSettings(partialSettings) {
  const storage = getChromeStorage();
  const current = await getSettings();
  const { models } = normalizeModels({
    ...current.models,
    ...(partialSettings.models || {}),
  });
  const next = {
    ...current,
    ...partialSettings,
    models,
  };
  next.verbosity = normalizeRefinementMode(next.verbosity, DEFAULT_SETTINGS.verbosity);

  if (!PROVIDERS[next.provider]) {
    next.provider = DEFAULT_SETTINGS.provider;
  }

  if (storage) {
    await storage.set({ [STORAGE_KEYS.SETTINGS]: next });
  }
  return next;
}

/**
 * Returns raw API key for a provider. ONLY call from extension pages or service worker.
 * Never send the return value to a content script or webpage.
 */
export async function getApiKey(providerId) {
  const storage = getChromeStorage();
  if (!storage) return '';
  const data = await storage.get(STORAGE_KEYS.API_KEYS);
  const map = data[STORAGE_KEYS.API_KEYS] || {};
  const val = map[providerId];
  return typeof val === 'string' ? val.trim() : '';
}

export async function getAllApiKeyStatus() {
  const storage = getChromeStorage();
  const result = {};
  const data = storage ? await storage.get(STORAGE_KEYS.API_KEYS) : {};
  const map = data[STORAGE_KEYS.API_KEYS] || {};

  for (const id of Object.keys(PROVIDERS)) {
    const raw = typeof map[id] === 'string' ? map[id].trim() : '';
    result[id] = {
      configured: raw.length > 0,
      masked: maskKey(raw),
    };
  }
  return result;
}

export async function setApiKey(providerId, key) {
  if (!PROVIDERS[providerId]) {
    throw new Error(`Unknown provider: ${providerId}`);
  }
  const storage = getChromeStorage();
  if (!storage) return;

  const data = await storage.get(STORAGE_KEYS.API_KEYS);
  const map = { ...(data[STORAGE_KEYS.API_KEYS] || {}) };
  const trimmed = typeof key === 'string' ? key.trim() : '';

  if (trimmed) {
    map[providerId] = trimmed;
  } else {
    delete map[providerId];
  }
  await storage.set({ [STORAGE_KEYS.API_KEYS]: map });
}

export function maskKey(raw) {
  if (!raw || raw.length < 8) return raw ? '••••' : '';
  const start = raw.slice(0, 4);
  const end = raw.slice(-4);
  return `${start}••••${end}`;
}

export async function getPublicSettings() {
  const settings = await getSettings();
  const keyStatus = await getAllApiKeyStatus();
  return {
    provider: settings.provider,
    model: settings.models[settings.provider] || PROVIDERS[settings.provider].defaultModel,
    targetMode: settings.targetMode,
    verbosity: settings.verbosity,
    allowClarification: settings.allowClarification,
    includeThreadContext: settings.includeThreadContext !== false,
    detectSecrets: settings.detectSecrets,
    showFloatingButton: settings.showFloatingButton,
    hasActiveKey: Boolean(keyStatus[settings.provider]?.configured),
  };
}
