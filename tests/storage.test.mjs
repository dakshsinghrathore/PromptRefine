import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS } from '../src/core/constants.js';
import { getActiveShortcut, getApiKey, getAllApiKeyStatus, getPublicSettings, getSettings, maskKey, parseShortcutParts, saveSettings, setApiKey, setSessionOnlyKeys } from '../src/core/storage.js';

function createMockArea() {
  const store = {};
  return {
    store,
    api: {
      async get(key) {
        return { [key]: store[key] };
      },
      async set(obj) {
        Object.assign(store, obj);
      },
      async remove(key) {
        delete store[key];
      },
    },
  };
}

function createMockChromeStorage() {
  const local = createMockArea();
  const session = createMockArea();
  return {
    store: local.store,
    sessionStore: session.store,
    storage: {
      local: local.api,
      session: session.api,
    },
  };
}

test('maskKey hides middle characters safely', () => {
  assert.equal(maskKey(''), '');
  assert.equal(maskKey('short'), '••••');
  assert.equal(maskKey('gsk_1234567890abcdef'), 'gsk_••••cdef');
});

test('storage saves settings and isolates API keys from getPublicSettings', async () => {
  const mock = createMockChromeStorage();
  globalThis.chrome = mock;

  try {
    const initial = await getSettings();
    assert.equal(initial.provider, 'groq');
    assert.equal(initial.models.groq, 'openai/gpt-oss-20b');

    await saveSettings({ provider: 'gemini', models: { gemini: 'gemini-3.5-flash-lite' }, targetMode: 'reasoning' });
    const updated = await getSettings();
    assert.equal(updated.provider, 'gemini');
    assert.equal(updated.targetMode, 'reasoning');
    assert.equal(updated.models.groq, 'openai/gpt-oss-20b'); // preserved

    await setApiKey('gemini', 'AIza_testkey_999999');
    assert.equal(await getApiKey('gemini'), 'AIza_testkey_999999');

    const status = await getAllApiKeyStatus();
    assert.equal(status.gemini.configured, true);
    assert.equal(status.gemini.masked, 'AIza••••9999');
    assert.equal(status.groq.configured, false);

    // Crucial security assertion: public settings must NEVER include raw or masked API keys
    const pub = await getPublicSettings();
    assert.equal(pub.hasActiveKey, true);
    assert.equal(JSON.stringify(pub).includes('AIza_testkey'), false);

    await setApiKey('gemini', '');
    assert.equal(await getApiKey('gemini'), '');
  } finally {
    delete globalThis.chrome;
  }
});

test('migrates retired llama-3.1-8b-instant Groq model to openai/gpt-oss-20b and persists it', async () => {
  assert.equal(
    PROVIDERS.groq.models.some((m) => m.id === 'llama-3.1-8b-instant'),
    false,
    'llama-3.1-8b-instant must not appear in Groq model list'
  );

  const mock = createMockChromeStorage();
  mock.store.promptrefine_settings = {
    provider: 'groq',
    models: {
      groq: 'llama-3.1-8b-instant',
      gemini: 'gemini-3.5-flash-lite',
      sarvam: 'sarvam-105b',
    },
    verbosity: 'concise',
  };
  globalThis.chrome = mock;

  try {
    const migrated = await getSettings();
    assert.equal(migrated.models.groq, 'openai/gpt-oss-20b');
    assert.equal(migrated.verbosity, 'quick');
    assert.equal(mock.store.promptrefine_settings.models.groq, 'openai/gpt-oss-20b');
  } finally {
    delete globalThis.chrome;
  }
});

test('setSessionOnlyKeys migrates keys cleanly between local and session and purges the old area', async () => {
  const mock = createMockChromeStorage();
  globalThis.chrome = mock;

  try {
    await setApiKey('groq', 'gsk_local_secret_12345');
    assert.equal(mock.store.promptrefine_api_keys.groq, 'gsk_local_secret_12345');
    assert.equal(mock.sessionStore.promptrefine_api_keys, undefined);

    // Enable session-only mode -> moves key to RAM session storage & wipes disk local storage
    const toSession = await setSessionOnlyKeys(true);
    assert.equal(toSession.area, 'session');
    assert.equal(toSession.migratedCount, 1);
    assert.equal(mock.store.promptrefine_api_keys, undefined, 'local disk key must be purged');
    assert.equal(mock.sessionStore.promptrefine_api_keys.groq, 'gsk_local_secret_12345');
    assert.equal(await getApiKey('groq'), 'gsk_local_secret_12345');

    const pub = await getPublicSettings();
    assert.equal(pub.sessionOnlyKeys, true);
    assert.equal(pub.hasActiveKey, true);
    assert.equal(JSON.stringify(pub).includes('gsk_local_secret'), false);

    // Writing another key in session-only mode must NOT touch local storage
    await setApiKey('gemini', 'AIza_session_only_99999');
    assert.equal(mock.store.promptrefine_api_keys, undefined);
    assert.equal(await getApiKey('gemini'), 'AIza_session_only_99999');

    // Disable session-only mode -> migrates back to local & clears session
    const toLocal = await setSessionOnlyKeys(false);
    assert.equal(toLocal.area, 'local');
    assert.equal(toLocal.migratedCount, 2);
    assert.equal(mock.sessionStore.promptrefine_api_keys, undefined);
    assert.equal(mock.store.promptrefine_api_keys.groq, 'gsk_local_secret_12345');
    assert.equal(mock.store.promptrefine_api_keys.gemini, 'AIza_session_only_99999');
  } finally {
    delete globalThis.chrome;
  }
});

test('parseShortcutParts and getActiveShortcut read live command bindings safely', async () => {
  assert.deepEqual(parseShortcutParts('Ctrl+Shift+W'), ['Ctrl', 'Shift', 'W']);
  assert.deepEqual(parseShortcutParts('Alt+Shift+P'), ['Alt', 'Shift', 'P']);
  assert.deepEqual(parseShortcutParts('⌃⇧W'), ['⌃', '⇧', 'W']);
  assert.deepEqual(parseShortcutParts(''), []);

  globalThis.chrome = {
    commands: {
      async getAll() {
        return [{ name: 'refine-prompt', shortcut: 'Ctrl+Shift+W' }];
      },
    },
  };
  try {
    assert.equal(await getActiveShortcut(), 'Ctrl+Shift+W');
    assert.equal(await getActiveShortcut('missing'), null);
  } finally {
    delete globalThis.chrome;
  }
});
