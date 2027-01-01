import { LIMITS } from '../core/constants.js';
import { scanForSecrets } from '../core/secret-guard.js';
import { getSettings, saveSettings } from '../core/storage.js';

const personalContext = document.getElementById('personalContext');
const charCount = document.getElementById('charCount');
const saveContextBtn = document.getElementById('saveContextBtn');
const saveStatus = document.getElementById('saveStatus');
const openShortcutsBtn = document.getElementById('openShortcutsBtn');

function updateCount() {
  const len = personalContext.value.length;
  charCount.textContent = `${len} / ${LIMITS.MAX_PERSONAL_CONTEXT_LENGTH}`;
}

async function init() {
  const settings = await getSettings();
  personalContext.value = settings.personalContext || '';
  updateCount();
}

personalContext.addEventListener('input', () => {
  saveStatus.textContent = '';
  updateCount();
});

saveContextBtn.addEventListener('click', async () => {
  const trimmed = personalContext.value.trim().slice(0, LIMITS.MAX_PERSONAL_CONTEXT_LENGTH);
  const scan = scanForSecrets(trimmed);
  if (scan.hasSecrets) {
    saveStatus.className = 'hint warn';
    saveStatus.textContent = `Blocked: possible secret detected (${scan.types.join(', ')}). Remove it before saving.`;
    return;
  }
  await saveSettings({ personalContext: trimmed });
  personalContext.value = trimmed;
  updateCount();
  saveStatus.className = 'hint ok';
  saveStatus.textContent = 'Saved locally.';
  setTimeout(() => {
    saveStatus.textContent = '';
  }, 2400);
});

openShortcutsBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

init();
