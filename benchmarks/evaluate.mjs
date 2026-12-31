/**
 * PromptRefine Benchmark & Evaluation Runner (Zero dependencies).
 *
 * Usage:
 *   Offline deterministic eval (no API key needed, ZERO fabricated LLM scores):
 *     node benchmarks/evaluate.mjs
 *
 *   Live API eval (uses your env key; never hardcodes keys):
 *     GROQ_API_KEY=... node benchmarks/evaluate.mjs --mode live --provider groq --model openai/gpt-oss-20b --limit 6
 */

import fs from 'node:fs';
import path from 'node:path';
import { classifyPrompt, resolveEffectiveDepth } from '../src/core/prompt-classifier.js';
import { filterConversationContext } from '../src/core/context-filter.js';
import { estimateTokens } from '../src/core/mode-config.js';
import { validateRefinedPrompt } from '../src/core/output-validator.js';
import { buildSystemPrompt, refinePrompt } from '../src/core/refinement-engine.js';
import { DEFAULT_SETTINGS } from '../src/core/constants.js';

const datasetPath = path.resolve(import.meta.dirname, 'dataset.json');
const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));

// Baseline v1 monolithic system prompt length measured from previous architecture (for honest delta comparison)
const LEGACY_V1_SYSTEM_TOKENS = {
  quick: 685,
  detailed: 705,
  engineering: 1090,
};

// Real user-supplied ChatGPT reference output for lr-01 (Find Center of Star Graph)
const GOLD_REF_STAR_GRAPH = `# Role: Senior DSA Instructor & Personal Coding Mentor

## 1. My Current Knowledge Level
I am currently learning DSA using C++. ZERO prior knowledge of Graphs.

## 2. Problem to Solve
**LeetCode Problem:** [Find Center of Star Graph](https://leetcode.com/problems/find-center-of-star-graph/description/)

## 3. Teaching Methodology
### Stage 1: Build the Foundation — What Are Graphs?
Explain vertices, edges, directed vs undirected, degree, and Star Graphs with analogies and ASCII diagrams.
### Stage 2: Understand the Problem
Translate into everyday English and break down examples.
### Stage 3: Develop the Logic — Think Before Coding
Guide me with questions before revealing the solution.
### Stage 4: Dry Run the Algorithm
Track variables in a table step by step.
### Stage 5: C++ Implementation
Explain every line after logic is established.
### Stage 6: Complexity Analysis
Derive Time and Space complexity.
### Stage 7: Knowledge Reinforcement
Summarize key ideas, common mistakes, 2-3 check questions, and next problem.

**Begin with Stage 1 only. Do not reveal the solution or jump ahead.**`;

function runOffline() {
  console.log(`\n=== PromptRefine Offline Evaluation (${dataset.length} sloppy prompts) ===\n`);

  let groupMatches = 0;
  let categoryMatches = 0;
  const sysTokenTotals = { quick: 0, detailed: 0, engineering: 0 };

  for (const item of dataset) {
    const hint = classifyPrompt(item.draft);
    if (hint.group === item.group) groupMatches += 1;
    if (hint.category === item.category) categoryMatches += 1;

    for (const mode of ['quick', 'detailed', 'engineering']) {
      const effectiveDepth = resolveEffectiveDepth(mode, hint);
      const sys = buildSystemPrompt({
        targetPlatform: 'ChatGPT',
        targetMode: 'auto',
        verbosity: mode,
        allowClarification: true,
        taskGroup: hint.group,
        taskCategory: hint.category,
        effectiveDepth,
        requestsStructuredTeaching: hint.requestsStructuredTeaching,
        isWellFormed: hint.isWellFormed,
        hasRepetition: hint.hasRepetition,
      });
      sysTokenTotals[mode] += estimateTokens(sys);
    }
  }

  console.log('1) Heuristic Classification Accuracy');
  console.log(`   - Group match:    ${groupMatches}/${dataset.length} (${((groupMatches / dataset.length) * 100).toFixed(1)}%)`);
  console.log(`   - Exact category: ${categoryMatches}/${dataset.length} (${((categoryMatches / dataset.length) * 100).toFixed(1)}%)`);

  console.log('\n2) System Prompt Token Consumption (est. avg tokens/call vs v1 monolithic baseline)');
  for (const mode of ['quick', 'detailed', 'engineering']) {
    const avg = Math.round(sysTokenTotals[mode] / dataset.length);
    const oldAvg = LEGACY_V1_SYSTEM_TOKENS[mode];
    const diffPct = (((avg - oldAvg) / oldAvg) * 100).toFixed(1);
    console.log(`   - ${mode.padEnd(11)} : ${avg} tokens  (v1 baseline ~${oldAvg}, delta ${diffPct}%)`);
  }

  console.log('\n3) Output Validator Verification (synthetic defects + ChatGPT gold reference)');
  const goldResult = validateRefinedPrompt({
    originalDraft: dataset.find((d) => d.id === 'lr-01').draft,
    refinedPrompt: GOLD_REF_STAR_GRAPH,
    mode: 'engineering',
    taskGroup: 'learning_education',
  });
  console.log(`   - Gold ref (ChatGPT Star Graph): valid=${goldResult.valid}, score=${goldResult.score}/100, warnings=${JSON.stringify(goldResult.warnings)}`);

  const defectCases = [
    { name: 'empty_output', orig: 'fix bug', out: '   ', expectValid: false },
    { name: 'unclosed_code_fence', orig: 'fix react bug', out: 'Debug this:\n```js\nconst x = 1;', expectValid: false },
    { name: 'answered_instead_of_refined', orig: 'give code in cpp', out: 'Here is the C++ code:\n```cpp\nint main(){}\n```', expectValid: false },
    { name: 'raw_json_leak', orig: 'help plan', out: '{"action":"refine","refined_prompt":"x"}', expectValid: false },
    { name: 'meta_instruction_leak', orig: 'should i start with brute force on leetcode?', out: 'You are a senior prompt architect. Use the progressive teaching blueprint outlined in the playbook.', expectValid: false, expectIssue: 'meta_instruction_leak' },
    { name: 'unrequested_stage_gating', orig: 'should i start with brute force on leetcode?', out: 'Explain LeetCode strategy. Begin with Stage 1 only. Do not jump ahead.', expectValid: true, expectWarn: 'unrequested_stage_gating' },
    { name: 'unrequested_ascii_diagram', orig: 'should i start with brute force on leetcode?', out: 'Include small ASCII diagrams to explain brute force vs optimized.', expectValid: true, expectWarn: 'unrequested_ascii_diagram' },
    { name: 'unrequested_persona_role', orig: 'honest opinion on learning rust?', out: '# Role: Senior Rust Architect\nGive your honest opinion on learning Rust.', expectValid: true, expectWarn: 'unrequested_persona_role', effectiveDepth: 'light', taskGroup: 'conversational' },
    { name: 'missing_redacted_secret', orig: 'fix key [REDACTED_SECRET_1]', out: 'Debug the API key failure with logs.', expectValid: true, expectIssue: 'missing_redacted_placeholder' },
    { name: 'duplicate_heading', orig: 'design api', out: '## Goal\nDesign API.\n## Goal\nDesign API again.', expectValid: true, expectWarn: 'duplicate_heading' },
    { name: 'missing_url', orig: 'explain https://leetcode.com/problems/two-sum/', out: 'Explain the Two Sum problem with examples.', expectValid: true, expectWarn: 'missing_url' },
    { name: 'wrapper_cleanup', orig: 'explain docker', out: 'Here is your refined prompt:\nExplain Docker basics with a small example.', expectValid: true, expectPrefixFree: true },
  ];

  let defectPassed = 0;
  for (const tc of defectCases) {
    const res = validateRefinedPrompt({
      originalDraft: tc.orig,
      refinedPrompt: tc.out,
      mode: 'detailed',
      effectiveDepth: tc.effectiveDepth || 'moderate',
      taskGroup: tc.taskGroup || 'general_productivity',
    });
    const ok =
      res.valid === tc.expectValid &&
      (!tc.expectIssue || res.issues.includes(tc.expectIssue)) &&
      (!tc.expectWarn || res.warnings.some((w) => w.startsWith(tc.expectWarn))) &&
      (!tc.expectPrefixFree || !/^here is your refined prompt/i.test(res.cleanedPrompt));
    if (ok) defectPassed += 1;
    console.log(`   - ${tc.name.padEnd(28)}: ${ok ? 'PASS' : 'FAIL'} (valid=${res.valid}, score=${res.score})`);
  }
  console.log(`   Summary: ${defectPassed}/${defectCases.length} defect checks passed.`);

  console.log('\n4) Anti-Inflation & Context-Contamination Scenario Matrix (10 representative prompts)');
  const starGraphHistory =
    'User: # Role: Senior DSA Instructor\n## Teaching Methodology\nBegin with Stage 1 only. Do not reveal the solution. Use ASCII diagrams.\nLeetCode Problem: Find Center of Star Graph (https://leetcode.com/problems/find-center-of-star-graph/description/)\n\nAssistant: Stage 1: What are graphs?';
  const scenarios = [
    { label: '1. Conversational LeetCode', mode: 'engineering', draft: dataset.find((d) => d.id === 'cv-01').draft, rawContext: starGraphHistory },
    { label: '2. Beginner concept explain', mode: 'detailed', draft: dataset.find((d) => d.id === 'cv-03').draft, rawContext: '' },
    { label: '3. Complex software impl', mode: 'engineering', draft: dataset.find((d) => d.id === 'cx-04').draft, rawContext: '' },
    { label: '4. README docs request', mode: 'detailed', draft: dataset.find((d) => d.id === 'wr-02').draft, rawContext: '' },
    { label: '5. Honest opinion request', mode: 'engineering', draft: dataset.find((d) => d.id === 'cv-02').draft, rawContext: '' },
    { label: '6. Research & comparison', mode: 'detailed', draft: dataset.find((d) => d.id === 'rs-01').draft, rawContext: '' },
    { label: '7. Repetitive casual draft', mode: 'detailed', draft: 'I want to fix my bug in React and my bug in React keeps crashing and the bug in React happens when I click save and save keeps crashing the React app again.', rawContext: '' },
    { label: '8. Relevant thread follow-up', mode: 'detailed', draft: 'ok can you give me the code in cpp so that i can paste it right away in my leetcode', rawContext: starGraphHistory },
    { label: '9. Irrelevant thread context', mode: 'detailed', draft: 'Write a polite email to my manager asking for Friday off.', rawContext: 'User: Give me 5 vegetarian dinner recipes.\n\nAssistant: Here are 5 recipes.' },
    { label: '10. Already well-written', mode: 'detailed', draft: dataset.find((d) => d.id === 'cv-04').draft, rawContext: '' },
  ];
  for (const s of scenarios) {
    const h = classifyPrompt(s.draft);
    const depth = resolveEffectiveDepth(s.mode, h);
    const ctx = filterConversationContext({ draft: s.draft, rawContext: s.rawContext, hint: h });
    console.log(
      `   - ${s.label.padEnd(28)}: group=${h.group.padEnd(22)} mode=${s.mode.padEnd(11)} -> depth=${depth.padEnd(8)} ctx=${ctx.usedContext ? `kept(stripped=${ctx.strippedDirectiveLines})` : `dropped(${ctx.droppedTurns})`}`
    );
  }
  console.log('\nNote: Live LLM output scores require running with --mode live and your own API key (no scores fabricated).\n');
}

async function runLive(args) {
  const providerIdx = args.indexOf('--provider');
  const modelIdx = args.indexOf('--model');
  const limitIdx = args.indexOf('--limit');
  const provider = providerIdx !== -1 ? args[providerIdx + 1] : 'groq';
  const model = modelIdx !== -1 ? args[modelIdx + 1] : 'openai/gpt-oss-20b';
  const limit = limitIdx !== -1 ? Number(args[limitIdx + 1]) : 6;

  const envKey = provider === 'groq' ? process.env.GROQ_API_KEY : provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.SARVAM_API_KEY;
  if (!envKey) {
    console.error(`Missing API key env var for provider "${provider}". Aborting live eval.`);
    process.exit(1);
  }

  const subset = dataset.slice(0, Math.min(limit, dataset.length));
  console.log(`\n=== Live Evaluation: ${provider}/${model} (${subset.length} prompts) ===\n`);
  let totalScore = 0;
  let totalIn = 0;
  let totalOut = 0;

  for (const item of subset) {
    try {
      const res = await refinePrompt({
        draft: item.draft,
        platformName: 'ChatGPT',
        settings: { ...DEFAULT_SETTINGS, provider, models: { ...DEFAULT_SETTINGS.models, [provider]: model }, verbosity: item.mode, allowClarification: false },
        apiKey: envKey,
      });
      totalScore += res.qualityScore;
      totalIn += res.usage.inputTokens;
      totalOut += res.usage.outputTokens;
      console.log(`[${item.id}] mode=${item.mode} score=${res.qualityScore} in=${res.usage.inputTokens} out=${res.usage.outputTokens} ${res.latencyMs}ms warnings=${res.qualityWarnings.join(',') || 'none'}`);
    } catch (err) {
      console.log(`[${item.id}] ERROR: ${err.message}`);
    }
  }
  console.log(`\nAvg local validator score: ${(totalScore / subset.length).toFixed(1)}/100 | Total est tokens: in=${totalIn}, out=${totalOut}`);
}

const args = process.argv.slice(2);
if (args.includes('--mode') && args[args.indexOf('--mode') + 1] === 'live') {
  runLive(args);
} else {
  runOffline();
}
