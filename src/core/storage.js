/**
 * Local storage helpers wrapping chrome.storage.local and optional chrome.storage.session.
 * Security note: chrome.storage.local is isolated from webpage scripts, NOT encrypted at rest
 * against local OS users or malicious extensions. Enabling `sessionOnlyKeys` moves API keys
 * into chrome.storage.session (RAM-only, wiped when the browser closes). Keys are never synced.
 */

import { DEFAULT_SETTINGS, LIMITS, PROVIDERS } from './constants.js';
import { normalizeRefinementMode } from './mode-config.js';
import { isValidProviderId } from './request-guard.js';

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

function getSessionStorage() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session) {
    return chrome.storage.session;
  }
  return null;
}

async function readKeyMap(storage) {
  if (!storage) return {};
  const data = await storage.get(STORAGE_KEYS.API_KEYS);
  return { ...(data?.[STORAGE_KEYS.API_KEYS] || {}) };
}

async function clearKeyMap(storage) {
  if (!storage) return;
  if (typeof storage.remove === 'function') {
    await storage.remove(STORAGE_KEYS.API_KEYS);
  } else {
    await storage.set({ [STORAGE_KEYS.API_KEYS]: {} });
  }
}

async function resolveKeyStorage() {
  const settings = await getSettings();
  const session = getSessionStorage();
  if (settings.sessionOnlyKeys && session) {
    return { area: 'session', storage: session, settings };
  }
  return { area: 'local', storage: getChromeStorage(), settings };
}

export function isSessionStorageAvailable() {
  return Boolean(getSessionStorage());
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

  if (!isValidProviderId(next.provider)) {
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
  const { storage } = await resolveKeyStorage();
  if (!storage) return '';
  const map = await readKeyMap(storage);
  const val = map[providerId];
  return typeof val === 'string' ? val.trim() : '';
}

export async function getAllApiKeyStatus() {
  const { storage } = await resolveKeyStorage();
  const result = {};
  const map = await readKeyMap(storage);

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
  if (!isValidProviderId(providerId)) {
    throw new Error(`Unknown provider: ${providerId}`);
  }
  const { area, storage } = await resolveKeyStorage();
  if (!storage) return;

  const map = await readKeyMap(storage);
  const trimmed = typeof key === 'string' ? key.trim() : '';
  if (trimmed.length > LIMITS.MAX_API_KEY_LENGTH) {
    throw new Error(`API key is too long (max ${LIMITS.MAX_API_KEY_LENGTH} characters).`);
  }

  if (trimmed) {
    map[providerId] = trimmed;
  } else {
    delete map[providerId];
  }
  await storage.set({ [STORAGE_KEYS.API_KEYS]: map });

  // When session-only mode is active, ensure no stale copy lingers in chrome.storage.local
  if (area === 'session') {
    const local = getChromeStorage();
    if (local) {
      const localMap = await readKeyMap(local);
      if (providerId in localMap) {
        delete localMap[providerId];
        if (Object.keys(localMap).length === 0) await clearKeyMap(local);
        else await local.set({ [STORAGE_KEYS.API_KEYS]: localMap });
      }
    }
  }
}

/**
 * Switches API key storage between chrome.storage.local (persistent) and
 * chrome.storage.session (RAM-only, cleared when browser closes), migrating
 * existing keys and wiping them from the previous storage area.
 */
export async function setSessionOnlyKeys(enabled) {
  const wantSession = Boolean(enabled);
  const local = getChromeStorage();
  const session = getSessionStorage();

  if (wantSession && !session) {
    throw new Error('Session-only storage is unavailable in this browser.');
  }

  const from = wantSession ? local : session;
  const to = wantSession ? session : local;
  const fromMap = await readKeyMap(from);
  const toMap = await readKeyMap(to);

  let migratedCount = 0;
  for (const [providerId, val] of Object.entries(fromMap)) {
    if (typeof val === 'string' && val.trim()) {
      toMap[providerId] = val.trim();
      migratedCount += 1;
    }
  }

  if (to && Object.keys(toMap).length > 0) {
    await to.set({ [STORAGE_KEYS.API_KEYS]: toMap });
  }
  if (from) {
    await clearKeyMap(from);
  }

  const settings = await saveSettings({ sessionOnlyKeys: wantSession });
  return {
    settings,
    migratedCount,
    area: wantSession ? 'session' : 'local',
  };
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
    sessionOnlyKeys: Boolean(settings.sessionOnlyKeys),
    hasActiveKey: Boolean(keyStatus[settings.provider]?.configured),
  };
}

/**
 * Splits a Chrome command shortcut string (e.g., "Ctrl+Shift+W" or macOS "⌘⇧W")
 * into displayable key caps. Returns [] when unassigned.
 */
export function parseShortcutParts(raw) {
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.includes('+')) {
    return trimmed
      .split('+')
      .map((part) => part.trim())
      .filter(Boolean);
  }
  // Chrome on macOS returns concatenated modifier glyphs such as "⌃⇧W" or "⌥⇧P"
  const macParts = trimmed.match(/[⌘⌃⌥⇧]|[^⌘⌃⌥⇧]+/g);
  return macParts ? macParts.map((p) => p.trim()).filter(Boolean) : [trimmed];
}

/**
 * Reads the currently bound keyboard shortcut for `refine-prompt` from chrome.commands.
 * Requires no extra permissions (top-level `commands` in manifest.json covers getAll()).
 */
export async function getActiveShortcut(commandName = 'refine-prompt') {
  if (typeof chrome === 'undefined' || !chrome.commands || typeof chrome.commands.getAll !== 'function') {
    return null; // API unavailable (e.g., non-extension preview)
  }
  try {
    const commands = await chrome.commands.getAll();
    const match = Array.isArray(commands) ? commands.find((c) => c?.name === commandName) : null;
    if (!match) return null;
    return typeof match.shortcut === 'string' ? match.shortcut.trim() : '';
  } catch {
    return null;
  }
}
