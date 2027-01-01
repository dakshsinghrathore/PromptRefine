/**
 * PromptRefine MV3 Background Service Worker.
 * Security boundary:
 * - API keys are read ONLY here (and in popup/options) via chrome.storage.local.
 * - API keys are NEVER sent to content scripts or webpages.
 * - Prompts are processed in-memory and never logged or persisted.
 */

import { LIMITS, MESSAGE_TYPES, PROVIDERS } from '../core/constants.js';
import { ERROR_CODES, PromptRefineError } from '../core/errors.js';
import { getProvider } from '../core/providers/index.js';
import { refinePrompt } from '../core/refinement-engine.js';
import { scanFields } from '../core/secret-guard.js';
import { getApiKey, getPublicSettings, getSettings } from '../core/storage.js';

const CONTEXT_MENU_ID = 'promptrefine-refine-selection';
const lastRequestByTab = new Map();

function isExtensionPageSender(sender) {
  const baseUrl = chrome.runtime.getURL('');
  return Boolean(sender?.id === chrome.runtime.id && sender?.url && sender.url.startsWith(baseUrl));
}

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: 'Refine prompt with PromptRefine',
        contexts: ['editable', 'selection'],
      });
    });
  } catch {
    // Ignore context menu creation errors on restricted profiles
  }
});

async function triggerTabRefinement(tab) {
  if (!tab?.id || isRestrictedUrl(tab.url)) {
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { type: MESSAGE_TYPES.TRIGGER_FROM_COMMAND });
  } catch {
    // Content script not pre-loaded (e.g., Perplexity, DeepSeek, or newly opened tab).
    // Inject generic adapter on demand using activeTab permission (no <all_urls>).
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: [
          'src/content/adapters/base.js',
          'src/content/adapters/gemini.js',
          'src/content/adapters/chatgpt.js',
          'src/content/adapters/claude.js',
          'src/content/adapters/grok.js',
          'src/content/adapters/generic.js',
          'src/content/content.js',
        ],
      });
      await chrome.tabs.sendMessage(tab.id, { type: MESSAGE_TYPES.TRIGGER_FROM_COMMAND });
    } catch {
      // Cannot script this page; fail silently without disrupting user
      chrome.action.setBadgeText({ tabId: tab.id, text: '!' }).catch(() => {});
      chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#dc2626' }).catch(() => {});
      setTimeout(() => {
        chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {});
      }, 2500);
    }
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'refine-prompt') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await triggerTabRefinement(tab);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  lastRequestByTab.delete(tabId);
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  await triggerTabRefinement(tab);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string' || sender?.id !== chrome.runtime.id) {
    return false;
  }

  switch (message.type) {
    case MESSAGE_TYPES.GET_PUBLIC_SETTINGS: {
      getPublicSettings()
        .then((settings) => sendResponse({ ok: true, settings }))
        .catch(() => sendResponse({ ok: false, error: { code: 'SETTINGS_ERROR', message: 'Failed to load settings.' } }));
      return true;
    }

    case MESSAGE_TYPES.OPEN_OPTIONS: {
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;
    }

    case MESSAGE_TYPES.TEST_CONNECTION: {
      if (!isExtensionPageSender(sender)) {
        sendResponse({ ok: false, error: { code: ERROR_CODES.AUTH_FAILED, message: 'Unauthorized sender.' } });
        return false;
      }
      handleTestConnection(message)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err) => sendResponse({ ok: false, error: serializeError(err) }));
      return true;
    }

    case MESSAGE_TYPES.REFINE_PROMPT: {
      handleRefineMessage(message, sender)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err) => sendResponse({ ok: false, error: serializeError(err) }));
      return true;
    }

    default:
      return false;
  }
});

async function handleTestConnection(message) {
  const providerId = PROVIDERS[message.provider] ? message.provider : 'groq';
  const meta = PROVIDERS[providerId];
  const provider = getProvider(providerId);
  const inlineKey = typeof message.apiKey === 'string' ? message.apiKey.trim() : '';
  const apiKey = inlineKey || (await getApiKey(providerId));
  const model = typeof message.model === 'string' && message.model.trim() ? message.model.trim() : meta.defaultModel;

  if (!apiKey) {
    throw new PromptRefineError(
      ERROR_CODES.NO_API_KEY,
      `Enter a ${meta.name} API key first before testing.`
    );
  }
  return provider.testConnection({ apiKey, model });
}

async function handleRefineMessage(message, sender) {
  const tabKey = sender?.tab?.id ?? 'popup';
  const isDeliberateFollowUp =
    Array.isArray(message.clarificationAnswers) && message.clarificationAnswers.length > 0
    || Boolean(message.verbosityOverride)
    || Boolean(message.maskSecrets)
    || Boolean(message.allowUnmaskedSecrets);
  const now = Date.now();
  const prev = lastRequestByTab.get(tabKey) || 0;
  if (!isDeliberateFollowUp && now - prev < LIMITS.MIN_REQUEST_INTERVAL_MS) {
    throw new PromptRefineError(
      ERROR_CODES.DEBOUNCED,
      'Please wait a moment before refining again.'
    );
  }
  lastRequestByTab.set(tabKey, now);

  const settings = await getSettings();
  const draft = typeof message.draft === 'string' ? message.draft : '';
  const platformName = typeof message.platformName === 'string' ? message.platformName : 'AI assistant';
  const threadContext =
    settings.includeThreadContext !== false && typeof message.threadContext === 'string'
      ? message.threadContext
      : '';
  const clarificationAnswers = Array.isArray(message.clarificationAnswers) ? message.clarificationAnswers : null;
  const allowedVerbosities = new Set(['quick', 'detailed', 'engineering', 'concise', 'balanced', 'blueprint']);
  const verbosityOverride = allowedVerbosities.has(message.verbosityOverride) ? message.verbosityOverride : null;
  const userChoseMask = Boolean(message.maskSecrets);
  const userChoseProceedUnmasked = Boolean(message.allowUnmaskedSecrets);

  // Check for probable secrets across draft, personal profile, and clarification answers before transmission
  if (settings.detectSecrets && !userChoseMask && !userChoseProceedUnmasked) {
    const scan = scanFields({
      draft,
      personalContext: settings.personalContext || '',
      clarificationAnswers,
    });
    if (scan.hasSecrets) {
      return {
        action: 'secret_warning',
        secretTypes: scan.types,
        secretCount: scan.count,
        sources: scan.sources,
      };
    }
  }

  const providerId = PROVIDERS[settings.provider] ? settings.provider : 'groq';
  const apiKey = await getApiKey(providerId);

  return refinePrompt({
    draft,
    platformName,
    settings,
    apiKey,
    threadContext,
    clarificationAnswers,
    verbosityOverride,
    maskSecrets: userChoseMask,
  });
}

function serializeError(err) {
  if (err && typeof err.toJSON === 'function') {
    return err.toJSON();
  }
  return {
    code: ERROR_CODES.PROVIDER_ERROR,
    message: 'Unexpected error while refining prompt. Your original draft is safe.',
  };
}
