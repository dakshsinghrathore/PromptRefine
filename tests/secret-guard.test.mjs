import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets, restoreSecrets, scanFields, scanForSecrets } from '../src/core/secret-guard.js';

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

test('detects expanded token formats and ignores placeholders/plain prose', () => {
  const anth = 'sk-ant-' + 'api03-AbCdEfGhIjKlMnOpQrStUvWx1234';
  const hf = 'hf_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz1234';
  const xai = 'xai-' + 'AbCdEfGhIjKlMnOpQrStUvWxYz1234';
  const npm = 'npm_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz1234567890';
  const sg = 'SG.' + 'AbCdEfGhIjKlMnOpQr' + '.' + 'AbCdEfGhIjKlMnOpQrStUvWxYz1234';
  const bearer = 'Authorization: Bearer ' + 'tok_live_9876543210abcdef';
  const inlineEnv = 'api_key=AbCdEf1234567890';

  const scan = scanForSecrets([anth, hf, xai, npm, sg, bearer, inlineEnv].join('\n'));
  assert.equal(scan.hasSecrets, true);
  assert.ok(scan.types.includes('Anthropic API Key'));
  assert.ok(scan.types.includes('Hugging Face Token'));
  assert.ok(scan.types.includes('xAI API Key'));
  assert.ok(scan.types.includes('npm Access Token'));
  assert.ok(scan.types.includes('SendGrid API Key'));
  assert.ok(scan.types.includes('Authorization Bearer Token'));
  assert.ok(scan.types.includes('Env Secret Assignment'));

  // Placeholders & plain English words must not trigger false positives
  const clean = scanForSecrets('API_KEY=your_api_key_here\nTOKEN=<paste-token>\npassword=checkmyemailnow');
  assert.equal(clean.hasSecrets, false);
});

test('scanFields catches secrets across draft, personalContext, and clarificationAnswers', () => {
  const res = scanFields({
    draft: 'Help me debug my React app crash',
    personalContext: `Using key ${FAKE_GROQ}`,
    clarificationAnswers: [{ question: 'Which token?', answer: `hf_${'A1b2C3d4E5f6G7h8I9j0K1l2M3n4'}` }],
  });
  assert.equal(res.hasSecrets, true);
  assert.deepEqual(res.sources, ['personal_profile', 'clarification_answers']);
  assert.ok(res.types.some((t) => t.includes('in personal profile')));
  assert.ok(res.types.some((t) => t.includes('in clarification answer')));
});
