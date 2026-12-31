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
    effectiveDepth: 'deep',
    taskGroup: 'software_development',
  });
  assert.ok(dup.warnings.some((w) => w.startsWith('duplicate_heading')));
  assert.ok(dup.warnings.includes('missing_verification_criteria'));
});

test('validateRefinedPrompt catches meta-leaks, unrequested stages, diagrams, roles, and inflation', () => {
  const leak = validateRefinedPrompt({
    originalDraft: 'Should I always start with brute force on LeetCode?',
    refinedPrompt:
      'You are a senior prompt architect. Answer using the progressive teaching blueprint outlined in the playbook, Stage 1 only.',
    effectiveDepth: 'light',
    taskGroup: 'conversational',
  });
  assert.equal(leak.fatal, true);
  assert.ok(leak.issues.includes('meta_instruction_leak'));

  const overEngineered = validateRefinedPrompt({
    originalDraft: 'Should I always start with brute force on LeetCode? Am I doing correct?',
    refinedPrompt:
      '# Role: Senior DSA Mentor\n## Stage 1: Foundations\nInclude ASCII diagrams and define every technical term.\n## Stage 2: Examples\n' +
      'Detailed assignment instructions here. '.repeat(26) +
      '\n## Stage 3: Check\nBegin with Stage 1 only. Do not jump ahead.',
    effectiveDepth: 'light',
    taskGroup: 'conversational',
  });
  assert.ok(overEngineered.warnings.includes('unrequested_stage_gating'));
  assert.ok(overEngineered.warnings.includes('unrequested_ascii_diagram'));
  assert.ok(overEngineered.warnings.includes('unrequested_glossary'));
  assert.ok(overEngineered.warnings.includes('unrequested_persona_role'));
  assert.ok(overEngineered.warnings.includes('disproportionate_inflation'));
  assert.ok(overEngineered.score < 50);

  // Legitimate natural conversational refinement scores 100/100 with zero warnings
  const natural = validateRefinedPrompt({
    originalDraft: 'Should I always start with brute force on LeetCode? Am I doing correct?',
    refinedPrompt:
      'When solving LeetCode problems, should I always start with a brute-force approach before optimizing? Is jumping straight to constraints and common patterns a good habit, and when is brute force still worth doing?',
    effectiveDepth: 'light',
    taskGroup: 'conversational',
  });
  assert.equal(natural.valid, true);
  assert.equal(natural.score, 100);
  assert.deepEqual(natural.warnings, []);
});
