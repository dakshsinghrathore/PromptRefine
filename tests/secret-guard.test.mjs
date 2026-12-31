import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets, restoreSecrets, scanForSecrets } from '../src/core/secret-guard.js';

const FAKE_GROQ = 'gsk_' + 'A1b2C3d4E5f6G7h8I9j0K1l2';
const FAKE_OPENAI = 'sk-proj-' + 'AbCdEfGhIjKlMnOpQrStUvWx1234';
const FAKE_GOOGLE = 'AIza' + 'SyD1234567890abcdefGHIJKLMNOPQRSTUV';
const FAKE_DB = 'postgres://admin:supersecretpw@db.example.com:5432/prod';
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

test('returns clean result for normal prompts without secrets', () => {
  const res = scanForSecrets('Explain how React useEffect cleanup prevents memory leaks.');
  assert.equal(res.hasSecrets, false);
  assert.equal(res.count, 0);
  assert.deepEqual(res.types, []);
});

test('detects multiple secret types', () => {
  const text = `Debug this:\n${FAKE_GROQ}\n${FAKE_OPENAI}\n${FAKE_GOOGLE}\n${FAKE_DB}\n${FAKE_JWT}`;
  const res = scanForSecrets(text);
  assert.equal(res.hasSecrets, true);
  assert.ok(res.count >= 5);
  assert.ok(res.types.includes('Groq API Key'));
  assert.ok(res.types.includes('Google API Key'));
  assert.ok(res.types.includes('Database URI with Credentials'));
  assert.ok(res.types.includes('Bearer JWT'));
});

test('redacts and restores secrets losslessly', () => {
  const original = `My config:\nOPENAI_API_KEY=${FAKE_OPENAI}\nDB=${FAKE_DB}\nHelp me fix auth.`;
  const redacted = redactSecrets(original);

  assert.ok(redacted.count >= 2);
  assert.equal(redacted.sanitizedText.includes(FAKE_OPENAI), false);
  assert.equal(redacted.sanitizedText.includes(FAKE_DB), false);
  assert.match(redacted.sanitizedText, /\[REDACTED_SECRET_1\]/);

  const simulatedRefined = `Goal: Fix auth error using the provided config:\n${redacted.sanitizedText}`;
  const restored = restoreSecrets(simulatedRefined, redacted.map);
  assert.ok(restored.includes(FAKE_OPENAI));
  assert.ok(restored.includes(FAKE_DB));
  assert.equal(restored.includes('[REDACTED_SECRET_'), false);

  // Idempotency: re-scanning redacted text should report zero remaining secrets
  const rescan = scanForSecrets(redacted.sanitizedText);
  assert.equal(rescan.hasSecrets, false);
});
