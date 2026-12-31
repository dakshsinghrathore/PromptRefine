import test from 'node:test';
import assert from 'node:assert/strict';
import { extractIntentAnchors, sanitizeRefinedPrompt, validateRefinedPrompt } from '../src/core/output-validator.js';

test('sanitizeRefinedPrompt strips wrapper phrases, <think> tags, and outer fences', () => {
  const raw = '<think>planning</think>\nHere is your refined prompt:\n```markdown\nExplain graphs clearly.\n```';
  assert.equal(sanitizeRefinedPrompt(raw), 'Explain graphs clearly.');
});

test('extractIntentAnchors preserves URLs, redacted secrets, and key terms', () => {
  const anchors = extractIntentAnchors(
    'debug auth error with [REDACTED_SECRET_1] on https://example.com/api/login'
  );
  assert.deepEqual(anchors.urls, ['https://example.com/api/login']);
  assert.deepEqual(anchors.placeholders, ['[REDACTED_SECRET_1]']);
  assert.ok(anchors.keywords.includes('debug'));
  assert.ok(anchors.keywords.includes('auth'));
});

test('validateRefinedPrompt catches fatal defects and soft warnings without LLM calls', () => {
  assert.equal(validateRefinedPrompt({ originalDraft: 'fix', refinedPrompt: '   ' }).fatal, true);
  assert.equal(
    validateRefinedPrompt({ originalDraft: 'fix react bug', refinedPrompt: 'Debug:\n```js\nconst a=1;' }).fatal,
    true
  );
  assert.equal(
    validateRefinedPrompt({
      originalDraft: 'give code in cpp',
      refinedPrompt: 'Here is the C++ code:\n```cpp\nint main(){}\n```',
    }).fatal,
    true
  );

  const missingUrl = validateRefinedPrompt({
    originalDraft: 'teach https://leetcode.com/problems/two-sum/',
    refinedPrompt: 'Explain the Two Sum problem with intuition and complexity.',
    mode: 'detailed',
  });
  assert.equal(missingUrl.valid, true);
  assert.ok(missingUrl.warnings.includes('missing_url'));

  const dup = validateRefinedPrompt({
    originalDraft: 'design auth api',
    refinedPrompt: '## Goal\nDesign an auth API.\n## Goal\nDesign an auth API.',
    mode: 'engineering',
    taskGroup: 'software_development',
  });
  assert.ok(dup.warnings.some((w) => w.startsWith('duplicate_heading')));
  assert.ok(dup.warnings.includes('missing_verification_criteria'));
});
