import { MESSAGE_TYPES, PROVIDERS, SUPPORTED_PLATFORMS } from '../core/constants.js';
import { getAllApiKeyStatus, getSettings, saveSettings, setApiKey } from '../core/storage.js';

const els = {
  activeTabStatus: document.getElementById('activeTabStatus'),
  statusPill: document.getElementById('statusPill'),
  providerSelect: document.getElementById('providerSelect'),
  providerTierHint: document.getElementById('providerTierHint'),
  modelSelect: document.getElementById('modelSelect'),
  apiKeyInput: document.getElementById('apiKeyInput'),
  keyState: document.getElementById('keyState'),
  getKeyLink: document.getElementById('getKeyLink'),
  saveKeyBtn: document.getElementById('saveKeyBtn'),
  clearKeyBtn: document.getElementById('clearKeyBtn'),
  testConnBtn: document.getElementById('testConnBtn'),
  testResult: document.getElementById('testResult'),
  targetModeSelect: document.getElementById('targetModeSelect'),
  verbositySelect: document.getElementById('verbositySelect'),
  clarifyToggle: document.getElementById('clarifyToggle'),
  threadContextToggle: document.getElementById('threadContextToggle'),
  secretGuardToggle: document.getElementById('secretGuardToggle'),
  floatingBtnToggle: document.getElementById('floatingBtnToggle'),
  shortcutsBtn: document.getElementById('shortcutsBtn'),
  optionsBtn: document.getElementById('optionsBtn'),
  platformsRow: document.getElementById('platformsRow'),
  privacyNote: document.getElementById('privacyNote'),
};

let settings = null;
let keyStatus = {};
let activeHost = '';

function populateProviders() {
  els.providerSelect.textContent = '';
  for (const p of Object.values(PROVIDERS)) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    els.providerSelect.appendChild(opt);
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

  els.providerSelect.value = pid;
  els.providerTierHint.textContent = meta.tierLabel;
  els.getKeyLink.href = meta.docsUrl;
  els.apiKeyInput.value = '';
  els.apiKeyInput.placeholder = ks.configured ? `Saved (${ks.masked}) — paste to replace` : `Paste ${meta.name} key (${meta.keyPrefix}…)`;
  els.keyState.textContent = ks.configured ? '● Saved' : '';
  els.clearKeyBtn.disabled = !ks.configured;

  populateModels(pid, settings.models[pid]);

  els.statusPill.className = `status-pill ${ks.configured ? 'ready' : 'warn'}`;
  els.statusPill.textContent = ks.configured ? 'Ready' : 'Needs Key';

  els.privacyNote.textContent = `${meta.privacyNote} Keys live only in chrome.storage.local (not encrypted at rest against local OS access). No backend or tracking.`;
}

function renderPlatforms() {
  els.platformsRow.textContent = '';
  let matchedName = '';
  for (const p of SUPPORTED_PLATFORMS) {
    const isActive = p.hosts.some((h) => activeHost === h || activeHost.endsWith(`.${h}`));
    if (isActive) matchedName = p.name;
    const chip = document.createElement('span');
    chip.className = `platform-chip${isActive ? ' active' : ''}`;
    chip.textContent = `${isActive ? '● ' : ''}${p.name}`;
    els.platformsRow.appendChild(chip);
  }

  if (matchedName) {
    els.activeTabStatus.textContent = `Active on ${matchedName}`;
  } else if (activeHost) {
    els.activeTabStatus.textContent = `Generic shortcut mode on ${activeHost}`;
  } else {
    els.activeTabStatus.textContent = 'Open Gemini, ChatGPT, or Claude';
  }
}

function setTestResult(text, cls = '') {
  els.testResult.textContent = text;
  els.testResult.className = `hint${cls ? ` ${cls}` : ''}`;
}

async function init() {
  populateProviders();
  settings = await getSettings();
  keyStatus = await getAllApiKeyStatus();

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && /^https?:/.test(tab.url)) {
      activeHost = new URL(tab.url).hostname;
    }
  } catch {
    activeHost = '';
  }

  renderProviderState();
  renderPlatforms();

  els.targetModeSelect.value = settings.targetMode;
  els.verbositySelect.value = settings.verbosity;
  els.clarifyToggle.checked = Boolean(settings.allowClarification);
  els.threadContextToggle.checked = settings.includeThreadContext !== false;
  els.secretGuardToggle.checked = Boolean(settings.detectSecrets);
  els.floatingBtnToggle.checked = Boolean(settings.showFloatingButton);
}

els.providerSelect.addEventListener('change', async () => {
  settings = await saveSettings({ provider: els.providerSelect.value });
  setTestResult('');
  renderProviderState();
});

els.modelSelect.addEventListener('change', async () => {
  settings = await saveSettings({
    models: { [settings.provider]: els.modelSelect.value },
  });
  setTestResult('');
});

els.saveKeyBtn.addEventListener('click', async () => {
  const raw = els.apiKeyInput.value.trim();
  if (!raw) {
    setTestResult('Paste an API key first.', 'err');
    return;
  }
  await setApiKey(settings.provider, raw);
  keyStatus = await getAllApiKeyStatus();
  renderProviderState();
  setTestResult('Saved locally.', 'ok');
});

els.clearKeyBtn.addEventListener('click', async () => {
  await setApiKey(settings.provider, '');
  keyStatus = await getAllApiKeyStatus();
  renderProviderState();
  setTestResult('Key removed.', '');
});

els.testConnBtn.addEventListener('click', async () => {
  const inlineKey = els.apiKeyInput.value.trim();
  els.testConnBtn.disabled = true;
  setTestResult('Testing…', '');

  try {
    const res = await chrome.runtime.sendMessage({
      type: MESSAGE_TYPES.TEST_CONNECTION,
      provider: settings.provider,
      model: els.modelSelect.value,
      apiKey: inlineKey || undefined,
    });
    if (res?.ok) {
      setTestResult(`Connected (${res.result.latencyMs}ms)`, 'ok');
    } else {
      setTestResult(res?.error?.message || 'Connection failed.', 'err');
    }
  } catch {
    setTestResult('Could not reach background worker.', 'err');
  } finally {
    els.testConnBtn.disabled = false;
  }
});

els.targetModeSelect.addEventListener('change', async () => {
  settings = await saveSettings({ targetMode: els.targetModeSelect.value });
});
els.verbositySelect.addEventListener('change', async () => {
  settings = await saveSettings({ verbosity: els.verbositySelect.value });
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

els.shortcutsBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

els.optionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

init();
