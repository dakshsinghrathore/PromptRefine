import { MESSAGE_TYPES, PROVIDERS, SUPPORTED_PLATFORMS } from '../core/constants.js';
import { REFINEMENT_MODES, normalizeRefinementMode } from '../core/mode-config.js';
import { getActiveShortcut, getAllApiKeyStatus, getSettings, isSessionStorageAvailable, parseShortcutParts, saveSettings, setApiKey, setSessionOnlyKeys } from '../core/storage.js';

const VERBOSITY_HINTS = {
  quick: REFINEMENT_MODES.quick.hint,
  detailed: REFINEMENT_MODES.detailed.hint,
  engineering: REFINEMENT_MODES.engineering.hint,
};

const PROVIDER_SHORT_TIERS = {
  groq: 'Free · No card',
  gemini: 'Free · AI Studio',
  sarvam: '₹100 credits',
};

const PROVIDER_SHORT_NAMES = {
  groq: 'Groq',
  gemini: 'Gemini',
  sarvam: 'Sarvam',
};

const els = {
  activeTabStatus: document.getElementById('activeTabStatus'),
  statusPill: document.getElementById('statusPill'),
  statusPillText: document.getElementById('statusPillText'),
  tabRefine: document.getElementById('tabRefine'),
  tabProviders: document.getElementById('tabProviders'),
  providerTabDot: document.getElementById('providerTabDot'),
  panelRefine: document.getElementById('panelRefine'),
  panelProviders: document.getElementById('panelProviders'),
  platformsRow: document.getElementById('platformsRow'),
  refineNowBtn: document.getElementById('refineNowBtn'),
  shortcutKeys: document.getElementById('shortcutKeys'),
  shortcutsBtn: document.getElementById('shortcutsBtn'),
  verbosityGroup: document.getElementById('verbosityGroup'),
  verbosityHint: document.getElementById('verbosityHint'),
  targetModeSelect: document.getElementById('targetModeSelect'),
  clarifyToggle: document.getElementById('clarifyToggle'),
  threadContextToggle: document.getElementById('threadContextToggle'),
  secretGuardToggle: document.getElementById('secretGuardToggle'),
  floatingBtnToggle: document.getElementById('floatingBtnToggle'),
  providerStripBtn: document.getElementById('providerStripBtn'),
  stripDot: document.getElementById('stripDot'),
  stripProvider: document.getElementById('stripProvider'),
  stripModel: document.getElementById('stripModel'),
  providerCards: document.getElementById('providerCards'),
  providerTierHint: document.getElementById('providerTierHint'),
  modelSelect: document.getElementById('modelSelect'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  toggleKeyVisBtn: document.getElementById('toggleKeyVisBtn'),
  keyState: document.getElementById('keyState'),
  getKeyLink: document.getElementById('getKeyLink'),
  saveKeyBtn: document.getElementById('saveKeyBtn'),
  clearKeyBtn: document.getElementById('clearKeyBtn'),
  testConnBtn: document.getElementById('testConnBtn'),
  testSpinner: document.getElementById('testSpinner'),
  testBtnLabel: document.getElementById('testBtnLabel'),
  testResult: document.getElementById('testResult'),
  sessionKeysToggle: document.getElementById('sessionKeysToggle'),
  optionsBtn: document.getElementById('optionsBtn'),
  privacyNote: document.getElementById('privacyNote'),
};

let settings = null;
let keyStatus = {};
let activeTab = null;
let activeHost = '';
let keyVisible = false;

function createEyeIcon(open) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  if (open) {
    const p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z');
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '12');
    c.setAttribute('cy', '12');
    c.setAttribute('r', '3');
    svg.append(p1, c);
  } else {
    const p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M10.7 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.3');
    const p2 = document.createElementNS(ns, 'path');
    p2.setAttribute('d', 'M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10.4 10.4 0 0 0 5.4-1.6');
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '3');
    line.setAttribute('y1', '3');
    line.setAttribute('x2', '21');
    line.setAttribute('y2', '21');
    svg.append(p1, p2, line);
  }
  return svg;
}

function renderEyeButton() {
  els.toggleKeyVisBtn.textContent = '';
  els.toggleKeyVisBtn.appendChild(createEyeIcon(keyVisible));
  els.toggleKeyVisBtn.setAttribute('aria-label', keyVisible ? 'Hide API key' : 'Show API key');
  els.apiKeyInput.type = keyVisible ? 'text' : 'password';
}

function switchTab(name, focusTab = false) {
  const isRefine = name === 'refine';
  els.tabRefine.setAttribute('aria-selected', String(isRefine));
  els.tabProviders.setAttribute('aria-selected', String(!isRefine));
  els.panelRefine.hidden = !isRefine;
  els.panelProviders.hidden = isRefine;
  if (focusTab) {
    (isRefine ? els.tabRefine : els.tabProviders).focus();
  }
}

function renderVerbosityGroup(value) {
  const mode = normalizeRefinementMode(value, 'detailed');
  const buttons = els.verbosityGroup.querySelectorAll('.seg-btn');
  for (const btn of buttons) {
    btn.setAttribute('aria-checked', String(btn.dataset.value === mode));
  }
  els.verbosityHint.textContent = VERBOSITY_HINTS[mode] || VERBOSITY_HINTS.detailed;
}

function renderProviderCards() {
  els.providerCards.textContent = '';
  for (const p of Object.values(PROVIDERS)) {
    const configured = Boolean(keyStatus[p.id]?.configured);
    const selected = settings.provider === p.id;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'provider-card';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(selected));
    btn.dataset.provider = p.id;

    const top = document.createElement('div');
    top.className = 'pc-top';

    const name = document.createElement('span');
    name.className = 'pc-name';
    name.textContent = PROVIDER_SHORT_NAMES[p.id] || p.name;

    const dot = document.createElement('span');
    dot.className = `pc-dot${configured ? ' configured' : ''}`;
    dot.title = configured ? 'API key saved' : 'No API key yet';

    top.append(name, dot);

    const tier = document.createElement('span');
    tier.className = 'pc-tier';
    tier.textContent = PROVIDER_SHORT_TIERS[p.id] || p.tierLabel;

    btn.append(top, tier);
    btn.addEventListener('click', async () => {
      if (settings.provider === p.id) return;
      settings = await saveSettings({ provider: p.id });
      setTestResult('');
      renderProviderState();
    });

    els.providerCards.appendChild(btn);
  }
}

function populateModels(providerId, selectedModel) {
  const meta = PROVIDERS[providerId];
  els.modelSelect.textContent = '';
  for (const m of meta.models) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    els.modelSelect.appendChild(opt);
  }
  els.modelSelect.value = meta.models.some((m) => m.id === selectedModel) ? selectedModel : meta.defaultModel;
}

function renderProviderState() {
  const pid = settings.provider;
  const meta = PROVIDERS[pid];
  const ks = keyStatus[pid] || { configured: false, masked: '' };
  const activeModel = settings.models[pid] || meta.defaultModel;

  renderProviderCards();
  populateModels(pid, activeModel);

  els.providerTierHint.textContent = meta.tierLabel;
  els.getKeyLink.href = meta.docsUrl;
  els.apiKeyInput.value = '';
  els.apiKeyInput.placeholder = ks.configured ? `Saved (${ks.masked})` : `Paste key (${meta.keyPrefix}…)`;
  els.keyState.textContent = ks.configured ? '● Saved' : '';
  els.clearKeyBtn.disabled = !ks.configured;

  // Header status badge
  els.statusPill.className = `status-badge ${ks.configured ? 'ready' : 'warn'}`;
  els.statusPillText.textContent = ks.configured ? 'Ready' : 'Needs Key';

  // Tab warning dot & bottom summary strip
  els.providerTabDot.classList.toggle('visible', !ks.configured);
  els.stripDot.className = `status-dot ${ks.configured ? 'ready' : 'warn'}`;
  els.stripProvider.textContent = PROVIDER_SHORT_NAMES[pid] || meta.name;
  els.stripModel.textContent = activeModel;

  // Provider-specific honest privacy note (safe text + inline code)
  els.privacyNote.textContent = '';
  const usingSession = Boolean(settings.sessionOnlyKeys && isSessionStorageAvailable());
  const mainText = document.createTextNode(
    usingSession ? `${meta.privacyNote} Keys live in ` : `${meta.privacyNote} Stored locally in `
  );
  const code = document.createElement('code');
  code.textContent = usingSession ? 'chrome.storage.session' : 'chrome.storage.local';
  const tail = document.createTextNode(
    usingSession
      ? ' (RAM-only, cleared when the browser closes). No backend or tracking.'
      : ' (not encrypted at rest against local OS access). No backend or tracking.'
  );
  els.privacyNote.append(mainText, code, tail);
}

function renderPlatforms() {
  els.platformsRow.textContent = '';
  let matchedName = '';
  for (const p of SUPPORTED_PLATFORMS) {
    const isActive = p.hosts.some((h) => activeHost === h || activeHost.endsWith(`.${h}`));
    if (isActive) matchedName = p.name;
    const chip = document.createElement('span');
    chip.className = `platform-chip${isActive ? ' active' : ''}`;
    chip.textContent = p.name.replace('Google ', '');
    els.platformsRow.appendChild(chip);
  }

  const isWebTab = Boolean(activeTab?.url && /^https?:/.test(activeTab.url));
  els.refineNowBtn.disabled = !isWebTab;

  if (matchedName) {
    els.activeTabStatus.textContent = `Connected · ${matchedName}`;
  } else if (activeHost) {
    els.activeTabStatus.textContent = `Shortcut mode · ${activeHost}`;
  } else {
    els.activeTabStatus.textContent = 'Open Gemini, ChatGPT, Claude, or Grok';
  }
}

function setTestResult(text, cls = '') {
  if (!text) {
    els.testResult.hidden = true;
    els.testResult.textContent = '';
    els.testResult.className = 'feedback';
    return;
  }
  els.testResult.hidden = false;
  els.testResult.textContent = text;
  els.testResult.className = `feedback${cls ? ` ${cls}` : ''}`;
}

function setTesting(testing) {
  els.testConnBtn.disabled = testing;
  els.testSpinner.hidden = !testing;
  els.testBtnLabel.textContent = testing ? 'Testing…' : 'Test Connection';
}

function renderShortcut(rawShortcut) {
  if (rawShortcut === null || !els.shortcutKeys) return;
  els.shortcutKeys.textContent = '';
  const parts = parseShortcutParts(rawShortcut);

  if (parts.length === 0) {
    const unset = document.createElement('span');
    unset.className = 'micro-hint';
    unset.textContent = 'Not set';
    els.shortcutKeys.appendChild(unset);
    els.refineNowBtn.title = 'Refine draft in active tab';
    return;
  }

  parts.forEach((key, idx) => {
    if (idx > 0) {
      const plus = document.createElement('span');
      plus.className = 'kbd-plus';
      plus.textContent = '+';
      els.shortcutKeys.appendChild(plus);
    }
    const kbd = document.createElement('kbd');
    kbd.textContent = key;
    els.shortcutKeys.appendChild(kbd);
  });

  const label = parts.join('+');
  els.refineNowBtn.title = `Refine draft in active tab (${label})`;
}

async function init() {
  renderEyeButton();
  settings = await getSettings();
  keyStatus = await getAllApiKeyStatus();
  renderShortcut(await getActiveShortcut());

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab || null;
    if (tab?.url && /^https?:/.test(tab.url)) {
      activeHost = new URL(tab.url).hostname;
    }
  } catch {
    activeTab = null;
    activeHost = '';
  }

  renderProviderState();
  renderPlatforms();
  renderVerbosityGroup(settings.verbosity);

  els.targetModeSelect.value = settings.targetMode;
  els.clarifyToggle.checked = Boolean(settings.allowClarification);
  els.threadContextToggle.checked = settings.includeThreadContext !== false;
  els.secretGuardToggle.checked = Boolean(settings.detectSecrets);
  els.floatingBtnToggle.checked = Boolean(settings.showFloatingButton);
  const sessionAvailable = isSessionStorageAvailable();
  els.sessionKeysToggle.checked = Boolean(settings.sessionOnlyKeys && sessionAvailable);
  els.sessionKeysToggle.disabled = !sessionAvailable;

  // First-time guidance: land on Providers if active provider has no key yet
  const hasActiveKey = Boolean(keyStatus[settings.provider]?.configured);
  switchTab(hasActiveKey ? 'refine' : 'providers');
}

// Tab switching + keyboard arrow support
els.tabRefine.addEventListener('click', () => switchTab('refine'));
els.tabProviders.addEventListener('click', () => switchTab('providers'));
els.providerStripBtn.addEventListener('click', () => switchTab('providers', true));

[els.tabRefine, els.tabProviders].forEach((tabEl) => {
  tabEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      switchTab(tabEl === els.tabRefine ? 'providers' : 'refine', true);
    }
  });
});

// Direct Refine Draft action on active tab (uses existing content script trigger)
els.refineNowBtn.addEventListener('click', async () => {
  if (!activeTab?.id) return;
  try {
    await chrome.tabs.sendMessage(activeTab.id, { type: MESSAGE_TYPES.TRIGGER_FROM_COMMAND });
    window.close();
  } catch {
    // Generic on-demand injection fallback if on another website
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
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
      await chrome.tabs.sendMessage(activeTab.id, { type: MESSAGE_TYPES.TRIGGER_FROM_COMMAND });
      window.close();
    } catch {
      els.activeTabStatus.textContent = 'Cannot refine on this page';
    }
  }
});

// Detail Level segmented radio control
els.verbosityGroup.addEventListener('click', async (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn || !btn.dataset.value) return;
  const val = btn.dataset.value;
  renderVerbosityGroup(val);
  settings = await saveSettings({ verbosity: val });
});

els.verbosityGroup.addEventListener('keydown', async (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  e.preventDefault();
  const btns = Array.from(els.verbosityGroup.querySelectorAll('.seg-btn'));
  const current = Math.max(0, btns.findIndex((b) => b.getAttribute('aria-checked') === 'true'));
  const next = e.key === 'ArrowRight' ? (current + 1) % btns.length : (current - 1 + btns.length) % btns.length;
  const val = btns[next].dataset.value;
  renderVerbosityGroup(val);
  btns[next].focus();
  settings = await saveSettings({ verbosity: val });
});

els.targetModeSelect.addEventListener('change', async () => {
  settings = await saveSettings({ targetMode: els.targetModeSelect.value });
});
els.clarifyToggle.addEventListener('change', async () => {
  settings = await saveSettings({ allowClarification: els.clarifyToggle.checked });
});
els.threadContextToggle.addEventListener('change', async () => {
  settings = await saveSettings({ includeThreadContext: els.threadContextToggle.checked });
});
els.secretGuardToggle.addEventListener('change', async () => {
  settings = await saveSettings({ detectSecrets: els.secretGuardToggle.checked });
});
els.floatingBtnToggle.addEventListener('change', async () => {
  settings = await saveSettings({ showFloatingButton: els.floatingBtnToggle.checked });
});
els.sessionKeysToggle.addEventListener('change', async () => {
  const enable = els.sessionKeysToggle.checked;
  try {
    const res = await setSessionOnlyKeys(enable);
    settings = res.settings;
    keyStatus = await getAllApiKeyStatus();
    renderProviderState();
    setTestResult(
      enable
        ? `Session-only enabled · ${res.migratedCount} key(s) moved to memory.`
        : `Persistent storage restored · ${res.migratedCount} key(s) saved locally.`,
      'ok'
    );
  } catch (err) {
    els.sessionKeysToggle.checked = Boolean(settings.sessionOnlyKeys);
    setTestResult(err?.message || 'Could not switch key storage mode.', 'err');
  }
});

els.modelSelect.addEventListener('change', async () => {
  settings = await saveSettings({
    models: { [settings.provider]: els.modelSelect.value },
  });
  setTestResult('');
  renderProviderState();
});

els.toggleKeyVisBtn.addEventListener('click', () => {
  keyVisible = !keyVisible;
  renderEyeButton();
});

els.saveKeyBtn.addEventListener('click', async () => {
  const raw = els.apiKeyInput.value.trim();
  if (!raw) {
    setTestResult('Paste an API key first.', 'err');
    els.apiKeyInput.focus();
    return;
  }
  await setApiKey(settings.provider, raw);
  keyStatus = await getAllApiKeyStatus();
  keyVisible = false;
  renderEyeButton();
  renderProviderState();
  setTestResult('API key saved locally.', 'ok');
});

els.apiKeyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.saveKeyBtn.click();
  }
});

els.clearKeyBtn.addEventListener('click', async () => {
  if (!keyStatus[settings.provider]?.configured) return;
  await setApiKey(settings.provider, '');
  keyStatus = await getAllApiKeyStatus();
  renderProviderState();
  setTestResult('API key removed from local storage.', '');
});

els.testConnBtn.addEventListener('click', async () => {
  const inlineKey = els.apiKeyInput.value.trim();
  setTesting(true);
  setTestResult('');

  try {
    const res = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.TEST_CONNECTION,
      provider: settings.provider,
      model: els.modelSelect.value,
      apiKey: inlineKey || undefined,
    });
    if (res?.ok) {
      setTestResult(`Connected · ${res.result.latencyMs}ms`, 'ok');
    } else {
      setTestResult(res?.error?.message || 'Connection failed.', 'err');
    }
  } catch {
    setTestResult('Could not reach background worker. Reload the extension.', 'err');
  } finally {
    setTesting(false);
  }
});

els.shortcutsBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

els.optionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

init();
