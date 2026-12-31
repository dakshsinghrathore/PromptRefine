import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS } from '../src/core/constants.js';
import { getApiKey, getAllApiKeyStatus, getPublicSettings, getSettings, maskKey, saveSettings, setApiKey } from '../src/core/storage.js';

function createMockChromeStorage() {
  const store = {};
  return {
    store,
    storage: {
      local: {
        async get(key) {
          return { [key]: store[key] };
        },
        async set(obj) {
          Object.assign(store, obj);
        },
      },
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
