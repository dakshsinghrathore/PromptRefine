# Architecture

PromptRefine is a Manifest V3 extension written in vanilla JavaScript. The service worker is the only part that calls provider APIs.

## Request flow

```mermaid
flowchart LR
  A["Draft in chat"] --> B["Content script and adapter"]
  B -->|"text and optional turns"| C["Service worker"]
  C --> D{"Secret found in draft?"}
  D -->|"yes"| E["Mask, send unmasked or cancel"]
  E -->|"mask or send"| F["Refinement engine"]
  D -->|"no"| F
  F -->|"trivial input"| G["No-op notice"]
  F -->|"classify and pick playbook"| H["Groq, Gemini or Sarvam"]
  H -->|"JSON"| I["Output validator"]
  I -->|"clarify"| J["Quick Clarify"]
  J --> C
  I -->|"refine and restore secrets"| K["Replace in place"]
```

## Refinement engine

- **Classifier** (`src/core/prompt-classifier.js`): local heuristics covering 22 task categories across 6 groups (`conversational`, `software_development`, `learning_education`, `research_analysis`, `writing_communication`, `general_productivity`), plus `general`, repetition/well-formedness checks, and explicit progressive-teaching detection.
- **Effective depth:** `resolveEffectiveDepth()` balances user mode (`Quick` / `Detailed` / `Engineering`) against prompt complexity (`light` / `moderate` / `deep`) so conversational advice questions and clear drafts stay light even in `Engineering` mode.
- **Guidance & Silent QC:** only the matched optional guidance entry is sent (omitted in `light` depth). Anti-inflation rules and a silent 7-point internal QC checklist forbid unrequested roles, stage gating, diagrams, glossaries, or playbook references.
- **Trivial input:** replies such as `ok`, `thanks` or `lgtm` skip the API call.
- **Target style:** `Auto`, `Standard` or `Reasoning / Spec`. The last omits step-by-step scaffolding and role-play filler.
- **Context filter** (`src/core/context-filter.js`): keeps up to the last 4 visible turns (max 2,800 chars) only when the draft is a genuine follow-up or shares strong topic overlap, and strips prior-task stage/role/methodology directives so unrelated earlier prompts cannot contaminate new drafts. Blocking Clarify is disabled on genuine follow-ups and self-contained conversational questions.
- **Inputs sent:** the draft, optional personal profile (`<user_profile>`), optional recent chat turns (`<conversation_context>`) and any clarification answers (`<user_clarifications>`).

## Output validator

`src/core/output-validator.js` runs locally, with no extra model call.

- **Strips:** wrapper prefixes, `<think>` blocks and stray outer code fences.
- **Rejects:** empty output, leaked raw JSON, leaked meta/playbook instructions, unclosed code fences (when the original draft has no code fence) and answers to the prompt instead of a rewrite.
- **Warns (non-fatal):** possible truncation, duplication, missing URLs, missing secret placeholders (recorded as a non-fatal issue), low intent coverage, unrequested stage gating, unrequested ASCII diagrams/glossaries, unrequested persona roles on light/conversational prompts, disproportionate inflation, historical directive leakage and missing deep-task structure (only at `deep` depth, and learning stages only when explicitly requested).

The Diff view shows warnings and a 0–100 score.

## Modes

Defined in `src/core/mode-config.js`.

| | Quick | Detailed | Engineering |
| :--- | :---: | :---: | :---: |
| Legacy names | `concise` | `balanced`, `detailed` | `blueprint` |
| Groq reasoning effort | low | low | medium |
| Groq GPT-OSS max tokens | 960 | 2048 | 3600 |
| Gemini max tokens | 900 | 2048 | 3800 |
| Sarvam max tokens | 900 | 1800 | 3200 |
| Temperature | 0.15 | 0.22 | 0.20 |
| Timeout | 18 s | 25 s | 40 s |

## Providers

- **Groq:** `openai/gpt-oss-20b` (default) and `openai/gpt-oss-120b`. Uses strict `json_schema` output, with one fallback to `json_object` on a schema-related HTTP 400. Saved users of retired models (such as `llama-3.1-8b-instant`) are migrated to `openai/gpt-oss-20b`.
- **Gemini:** the key goes in the `x-goog-api-key` header, and `thought` parts are removed before parsing.
- **Sarvam:** returns HTTP 402 once credits run out.

## Limits

Defined in `src/core/constants.js`: drafts of 4–15,000 characters, a profile of up to 800 characters and an 800 ms per-tab debounce. Deliberate panel actions (clarification answers, mode override and Secret Guard choices) bypass the debounce.

## Security

- **Permissions:** `storage`, `activeTab`, `contextMenus`, `scripting`. The keyboard shortcut is declared under the top-level `commands` key in `manifest.json` (not in `permissions`).
- **Hosts:** API access is limited to the three providers. Content scripts auto-inject only on Gemini, ChatGPT, Claude and Grok; other sites are accessed only on explicit invocation via `activeTab`.
- **CSP:** `script-src 'self'; object-src 'self';`
- **Secret Guard:** scans the draft, personal profile, and clarification answers interactively (mask, send unmasked with a single-use short-lived nonce, or cancel), blocks probable secrets when saving the profile on Options, and scrubs thread context automatically.
- **API key storage:** defaults to `chrome.storage.local` (isolated from webpages, unencrypted at rest on disk) with an opt-in **Session-only API keys** toggle (`chrome.storage.session`, RAM-only and cleared on browser exit).
- **Rate & input bounds:** per-tab 800 ms debounce, cross-tab 12 req/min sliding window (persisted in `chrome.storage.session` when available), `platformName` and `model` allow-lists, and bounded `clarificationAnswers` (3 entries, 240 chars each) and API keys (512 chars).
- **UI:** rendered in a `closed` Shadow DOM without `innerHTML`, with `use_dynamic_url: true` on `web_accessible_resources`.
- **Prompt injection:** all XML-tagged inputs (draft, profile, chat context and clarification answers) are marked as untrusted data in the system prompt.

## Project layout

```text
src/
  background/   API gateway, commands, context menu, secret check
  content/      Floating UI and per-site adapters
  core/         Classifier, engine, validator, secret guard, providers
  popup/        Refine and Providers tabs
  options/      Profile, shortcut help, privacy notes
  styles/       Floating UI styles
assets/         Icons and logos
benchmarks/     Sample prompts and evaluation runner
tests/          Node test suite
```

## Live benchmark

This calls a real API and uses your quota. Set `GROQ_API_KEY`, `GEMINI_API_KEY` or `SARVAM_API_KEY`, then run:

```powershell
$env:GROQ_API_KEY="YOUR_KEY"
node benchmarks/evaluate.mjs --mode live --provider groq --model openai/gpt-oss-20b --limit 6
```

## Fixing a chat site

Update the matching file in `src/content/adapters/` and add a regression test to `tests/adapters.test.mjs`.
