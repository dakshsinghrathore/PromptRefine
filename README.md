<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg" />
    <img src="assets/logo-dark.svg" alt="PromptRefine — Raw Input to Precision Prompts" width="380" />
  </picture>

  <h1>PromptRefine</h1>

  <p>
    Local-only Manifest V3 browser extension that turns rough, unstructured drafts into clear, execution-ready prompts directly inside Google Gemini, ChatGPT, and Claude.
  </p>

  <p>
    <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-6366f1?style=flat-square" />
    <img alt="Zero Dependencies" src="https://img.shields.io/badge/Dependencies-0-22d3ee?style=flat-square" />
    <img alt="Vanilla JavaScript ES Modules" src="https://img.shields.io/badge/Stack-Vanilla%20JS%20(ESM)-0f172a?style=flat-square" />
    <img alt="No Backend Required" src="https://img.shields.io/badge/Backend-None-34d399?style=flat-square" />
  </p>
</div>

> **Manual control guarantee:** PromptRefine **never** clicks Send, dispatches Enter, or submits a prompt automatically. If a request fails, times out, or returns invalid output, your original draft stays untouched.

---

## Contents

- [Overview](#overview)
- [Brand Assets](#brand-assets)
- [Features](#features)
- [How It Works](#how-it-works)
- [Installation](#installation)
- [Configuration](#configuration)
- [Usage Guide](#usage-guide)
- [Project Structure](#project-structure)
- [Technology Stack](#technology-stack)
- [Testing & Benchmarking](#testing--benchmarking)
- [Privacy & Security](#privacy--security)
- [Known Limitations](#known-limitations)
- [Contributing](#contributing)
- [License](#license)

---

## Overview

Most AI conversations degrade early for the same reason: you type a rough thought mid-flow, forget to mention constraints or output expectations, and spend extra turns correcting the model.

**PromptRefine** solves that inside the chat composer you already use:

1. Type your prompt naturally on Gemini, ChatGPT, or Claude.
2. Trigger PromptRefine (`Alt+Shift+P`, the floating **Refine** button, popup **Refine Draft**, or right-click context menu).
3. Review the restructured prompt—replaced cleanly in-place with **Undo**, **Copy**, **Diff**, and **Deeper** controls.
4. Edit if you want, then submit manually.

It runs completely locally with **no backend server, no database, no build step, and no runtime npm dependencies**. Bring your own free-tier API key from Groq or Google AI Studio (or optional Sarvam AI credits).

---

## Brand Assets

The repository includes production SVG and PNG brand assets in `assets/` using the *Distillation Prism* mark (unstructured fragments passing through a diagonal filter into aligned output). UI screenshots and demo GIFs are not yet checked into this repository.

| Asset | Purpose | Preview |
| :--- | :--- | :---: |
| `assets/logo.svg` | Primary 128×128 rounded-squircle icon mark (used in popup and options headers) | <img src="assets/logo.svg" alt="PromptRefine primary icon mark" width="48" /> |
| `assets/logo-dark.svg` | Horizontal wordmark for dark backgrounds | <img src="assets/logo-dark.svg" alt="PromptRefine dark-background wordmark" width="210" /> |
| `assets/logo-light.svg` | Horizontal wordmark for light backgrounds | <img src="assets/logo-light.svg" alt="PromptRefine light-background wordmark" width="210" /> |
| `assets/logo-mono-dark.svg` | Single-color dark mark for light surfaces | <img src="assets/logo-mono-dark.svg" alt="PromptRefine monochrome dark mark" width="40" /> |
| `assets/logo-mono-light.svg` | Single-color light mark for dark surfaces | <img src="assets/logo-mono-light.svg" alt="PromptRefine monochrome light mark" width="40" /> |
| `assets/icon{16,32,48,128}.png` | Extension toolbar, store, and favicon PNGs registered in `manifest.json` | `16`, `32`, `48`, `128` px |

---

## Features

### In-Chat Integration
- **Dedicated platform adapters** for **Google Gemini** (`gemini.google.com`), **ChatGPT** (`chatgpt.com`, `chat.openai.com`), and **Claude** (`claude.ai`).
- **On-demand generic fallback** via `activeTab` and `chrome.scripting` when triggered manually on other websites (no background `<all_urls>` access).
- **Rich-editor safe replacement** using an ordered fallback chain (`execCommand('insertText')`, synthetic `ClipboardEvent('paste')`, native textarea prototype setter, and paragraph DOM nodes) followed by verification.
- **Selection-aware refinement:** Highlight a subsection inside the input box to refine and replace only that range while keeping the full original text for Undo.
- **Attachment guard:** Detects embedded images, mentions, or non-text chips inside rich composers and opens **Preview + Copy** instead of overwriting them.
- **Isolated Shadow DOM UI:** Floating button, `Refining prompt…` pill, Quick Clarify bar, Secret Guard warning, and Diff viewer render inside a Shadow DOM using safe DOM APIs (no `innerHTML`) with viewport-clamped positioning and sticky headers/footers.

### Task-Aware Refinement Engine
- **Zero-cost heuristic pre-filter** (`src/core/prompt-classifier.js`) covers **21 categories across 5 groups** (plus `general`):
  - *Software Development:* `debugging`, `security_audit`, `performance`, `code_review`, `software_architecture`, `api_integration`, `coding`
  - *Learning & Education:* `dsa`, `interview_prep`, `tutorial`, `learning`
  - *Research & Analysis:* `product_comparison`, `market_research`, `technical_research`
  - *Writing & Communication:* `email`, `social_media`, `documentation`, `message`
  - *General Productivity:* `planning`, `brainstorming`, `problem_solving`
- **Selective playbook injection:** Sends only the matched task playbook in `detailed` and `engineering` modes (and none in `quick` mode) to reduce input token usage.
- **Trivial-input short-circuit:** Skips API calls entirely for short conversational replies such as `ok`, `yes`, `thanks`, `continue`, or `lgtm`.
- **Target model style:** Choose `Auto`, `Standard`, or `Reasoning / Spec` (omits *"think step by step"* scaffolding and filler role-play for reasoning models).
- **Local output validation** (`src/core/output-validator.js`): Runs with zero extra LLM calls to strip wrapper prefixes, `<think>` blocks, and stray outer fences; rejects fatal defects (empty output, raw JSON leak, unclosed code fence, accidental prompt-answering); and flags soft warnings (possible truncation, duplicate headings/sentences, missing URLs, missing `[REDACTED_SECRET_N]` placeholders, low intent coverage, missing structure/verification cues) with a `0–100` score displayed inside the Diff view.

### Context, Clarification & Controls
- **Quick Clarify (new chats):** Asks up to 3 short questions (up to 4 clickable chips plus a custom text box, `Enter` to submit, or **Skip & refine anyway**) instead of inventing missing requirements. Redundant `"Other"` chips are filtered automatically.
- **Recent chat context (follow-ups):** Optionally reads the last 2–4 visible turns in-memory (capped at `2,800` chars) with smart compression that preserves URLs, problem titles, headings, and opening/closing text—and automatically disables blocking Clarify on follow-up drafts like *"give me the code in cpp"*.
- **Personal Context Profile:** Optional 800-character local profile in Options (for example, your programming language, learning level, or stack) applied across Gemini, ChatGPT, and Claude.
- **Local Secret Guard:** Scans drafts locally before sending and lets you **Mask & Refine** (restored locally afterward), **Send Unmasked**, or **Cancel**. Secrets inside thread context are scrubbed silently before send.
- **Tabbed Popup (`Refine` | `Providers`):** Compact `384 px` dark-mode popup with segmented controls, accessible `role="switch"` toggles, provider status cards, Show/Hide API key toggle, connection latency test, and direct **Refine Draft** action. Automatically opens `Providers` when no key is configured for the active provider.

---

## How It Works

```mermaid
flowchart LR
  A["Draft in AI Chat"] --> B["Content Script & Platform Adapter"]
  B -->|"text + optional recent turns"| C["MV3 Service Worker"]
  C -->|"local secret scan"| D{"Secret Found?"}
  D -->|"yes"| E["Warn: Mask / Unmasked / Cancel"]
  E --> F
  D -->|"no"| F["Refinement Engine"]
  F -->|"trivial"| G["Instant no_op Toast"]
  F -->|"soft classify + 1 playbook"| H["Groq / Gemini / Sarvam API"]
  H -->|"strict JSON"| I["Local Output Validator"]
  I -->|"clarify"| J["Quick Clarify Chips"]
  J --> C
  I -->|"refine (restore secrets)"| K["Safe In-Place Replace + Undo/Diff/Deeper"]
```

### Refinement Modes

Each mode pairs tailored prompt instructions with provider-specific parameter profiles defined in `src/core/mode-config.js`:

| Mode | Legacy Aliases | Best For | Groq `reasoning_effort` | Groq `max_completion_tokens` (GPT-OSS / Llama) | Temp | Timeout |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| **Quick** | `concise` | Short everyday queries and tight rewrites | `low` | `960` / `650` | `0.15` | `18 s` |
| **Detailed** *(default)* | `balanced`, `detailed` | Structured, context-aware prompts | `low` | `2048` / `1300` | `0.22` | `25 s` |
| **Engineering** | `blueprint` | Phased specs, teaching stages, verification criteria | `medium` | `3600` / `2500` | `0.20` | `40 s` |

Gemini and Sarvam consume matching limits from the same config (`900 / 2048 / 3800` output tokens for Gemini; `900 / 1800 / 3200` for Sarvam).

---

## Installation

PromptRefine is distributed as an unpacked Chromium extension (no build step or `npm install` needed).

1. **Clone or download** this repository:
   ```bash
   git clone https://github.com/dakshsinghrathore/PromptRefine.git
   ```
2. Open your Chromium browser's extensions page:
   - **Chrome:** `chrome://extensions/`
   - **Brave:** `brave://extensions/`
   - **Edge:** `edge://extensions/`
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `PromptRefine` folder (the directory containing `manifest.json`).
5. Pin **PromptRefine** to the toolbar and open the popup to add one API key (see [Configuration](#configuration)).

After pulling updates, click **Reload** on the PromptRefine card in `chrome://extensions/` and refresh any open Gemini, ChatGPT, or Claude tabs.

---

## Configuration

### Required: One Provider API Key

Only **one** configured provider is required. Open the extension popup → **Providers**, select a provider card, paste your key, click **Save**, then click **Test Connection**.

| Provider | Tier (Verified Dec 2026) | Configured Models | Endpoint & Auth Header |
| :--- | :--- | :--- | :--- |
| **[Groq](https://console.groq.com/keys)** *(default)* | Free tier, no credit card | `openai/gpt-oss-20b` *(default)*, `openai/gpt-oss-120b`, `llama-3.1-8b-instant` | `https://api.groq.com/openai/v1/chat/completions` (`Authorization: Bearer`) |
| **[Google Gemini API](https://aistudio.google.com/apikey)** | Free tier (Google AI Studio) | `gemini-3.5-flash-lite` *(default)*, `gemini-3.8-flash` | `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` (`x-goog-api-key`) |
| **[Sarvam AI](https://dashboard.sarvam.ai)** | ₹100 one-time signup credits *(not recurring)* | `sarvam-105b` | `https://api.sarvam.ai/v2/chat/completions` (`api-subscription-key`) |

Notes:
- **Groq** uses `json_schema` strict structured outputs with an automatic single fallback to `json_object` if a model returns HTTP 400 on schema parameters. For `openai/gpt-oss-*` models, PromptRefine sends `reasoning_effort` and `reasoning_format: "hidden"`.
- **Google Gemini API** passes the key in the `x-goog-api-key` header (never in the query string) and filters out `thought` parts before parsing. On the free tier, Google states prompts may be used to improve its products.
- **Sarvam AI** stops with HTTP 402 once the ₹100 signup credits are depleted.
- No `.env` file or server configuration is used by the extension itself. Environment variables are only used when running the optional live benchmark script.

### Optional Settings

All settings are stored locally in `chrome.storage.local` and default to:

| Setting | Default | Description |
| :--- | :--- | :--- |
| `provider` | `groq` | Active inference provider (`groq`, `gemini`, `sarvam`) |
| `verbosity` | `detailed` | Canonical refinement mode (`quick`, `detailed`, `engineering`; legacy values migrate automatically) |
| `targetMode` | `auto` | Output style (`auto`, `standard`, `reasoning`) |
| `allowClarification` | `true` | Ask up to 3 clarifying questions on ambiguous new chats |
| `includeThreadContext` | `true` | Send last 2–4 visible turns (max `2,800` chars, scrubbed) for follow-up context |
| `detectSecrets` | `true` | Scan drafts locally and offer reversible masking before sending |
| `showFloatingButton` | `true` | Show the floating **Refine** trigger beside supported chat composers |
| `personalContext` | `""` | Optional profile (max `800` chars) configured on the **Options** page |

Hard limits in `src/core/constants.js`: draft length `4–15,000` characters, `800 ms` per-tab debounce (bypassed for deliberate panel button actions such as Quick Clarify submission, Secret Guard choices, and **Deeper**).

---

## Usage Guide

### Ways to Trigger Refinement
1. **Keyboard shortcut:** Press `Alt+Shift+P` (macOS: `Alt+Shift+P`). Remap anytime at `chrome://extensions/shortcuts` or via **Edit** in the popup.
2. **Floating button:** Click the **Refine** pill anchored near the top-right edge of the composer on Gemini, ChatGPT, or Claude.
3. **Popup button:** Click **Refine Draft** inside the popup's **Refine** tab.
4. **Context menu:** Right-click inside an editable field or selection and choose **Refine prompt with PromptRefine**.

### Post-Refinement Controls
- **Undo:** Restores the exact original draft (prompts for confirmation if you edited the refined text afterward).
- **Copy:** Copies the refined prompt to your clipboard (also available in **Preview Only** mode when attachments are present).
- **Diff / Hide:** Compares **Original** vs **Refined** side by side (stacked vertically inside the panel) and shows local quality check warnings if any exist.
- **Deeper:** Re-refines the original draft in **Engineering** mode while preserving thread context and Undo safety.
- **Escape:** Closes any open floating panel.

### Illustrative Example

**Raw draft:**
> `my react app crashes with TypeError undefined is not a function in useEffect fix it`

**Typical Detailed output *(illustrative)*:**
> **Objective:** Identify the root cause of the `TypeError: undefined is not a function` occurring inside `useEffect` in my React application and provide a minimal fix.  
> **Context:** `[paste the relevant component/useEffect code and React version]`  
> **Constraints:** Preserve existing behavior; do not refactor unrelated code.  
> **Output:** 1) Root cause, 2) Minimal patch/diff, 3) Quick check to confirm the error is resolved.

---

## Project Structure

```text
PromptRefine/
├── manifest.json                 # MV3 manifest (permissions, shortcuts, content scripts, CSP)
├── package.json                  # Zero-dependency package metadata and `npm test` script
├── assets/                       # PNG toolbar icons (16/32/48/128) and SVG brand variants
├── benchmarks/
│   ├── dataset.json              # 32 representative sloppy prompts across 8 task groups
│   └── evaluate.mjs              # Offline deterministic & optional live evaluation runner
├── src/
│   ├── background/
│   │   └── service-worker.js     # Sole API gateway, commands, context menu, secret gate
│   ├── content/
│   │   ├── content.js            # Shadow DOM UI, Clarify, Secret Guard, Undo/Diff/Deeper
│   │   └── adapters/             # base.js, gemini.js, chatgpt.js, claude.js, generic.js
│   ├── core/
│   │   ├── constants.js          # Providers, models, defaults, limits, message types
│   │   ├── mode-config.js        # Quick / Detailed / Engineering profiles & legacy mapping
│   │   ├── prompt-classifier.js  # Heuristic task-category & triviality pre-filter
│   │   ├── refinement-engine.js  # System prompt builder, JSON parsing, orchestration
│   │   ├── output-validator.js   # Local sanitization, defect checks, intent anchor scoring
│   │   ├── secret-guard.js       # Heuristic secret scanner & reversible local masking
│   │   ├── storage.js            # chrome.storage.local wrapper (keys never synced)
│   │   ├── errors.js             # HTTP/runtime error mapping with key redaction
│   │   └── providers/            # index.js, groq.js, gemini.js, sarvam.js
│   ├── popup/                    # Tabbed popup UI (Refine | Providers)
│   ├── options/                  # Personal Context Profile, shortcut help, privacy notes
│   └── styles/
│       └── floating-button.css   # Shadow DOM isolated floating UI stylesheet
└── tests/                        # Node built-in test suite (8 test files, 40 tests)
```

---

## Technology Stack

- **Browser Extension Platform:** Chrome Extensions Manifest V3
- **Language & Runtime:** Vanilla JavaScript (ES Modules for service worker, popup, options, tests, and benchmarks; isolated-world classic scripts for content scripts)
- **UI & Styling:** HTML5, CSS3 custom properties, Shadow DOM (`mode: 'open'`), inline SVGs
- **Browser APIs:** `chrome.storage.local`, `chrome.commands`, `chrome.contextMenus`, `chrome.runtime`, `chrome.tabs`, `chrome.scripting`, `fetch` with `AbortController`
- **Testing & Tooling:** Node.js built-in test runner (`node:test`) and `node:assert/strict` (tested on Node 20+; zero third-party packages)

---

## Testing & Benchmarking

No `npm install` is required.

### Run Unit & Static Security Tests
```bash
npm test
# or directly:
node --test tests/*.test.mjs
```
Covers manifest validity, minimum permissions, no hardcoded keys / `eval` / `innerHTML` / `.submit()` / `.click()` in content scripts, task classification, secret detection and lossless round-trip redaction, storage isolation, provider request/error handling, output validation, and platform adapters (mock DOM).

### Run the Offline Evaluation Benchmark
```bash
node benchmarks/evaluate.mjs
```
Runs deterministically with zero API calls across the 32 prompts in `benchmarks/dataset.json` to report heuristic classification accuracy, estimated system-prompt token budgets per mode, and output-validator checks (including synthetic defect cases and a reference Star Graph DSA lesson prompt).

### Run Optional Live API Evaluation
Supply your own key via environment variable (never hardcode keys into source files):
```powershell
# PowerShell
$env:GROQ_API_KEY="YOUR_KEY"
node benchmarks/evaluate.mjs --mode live --provider groq --model openai/gpt-oss-20b --limit 6
```
Supported env vars: `GROQ_API_KEY`, `GEMINI_API_KEY`, `SARVAM_API_KEY`.

---

## Privacy & Security

- **Minimal permissions:** `permissions` is `["storage", "activeTab", "commands", "contextMenus", "scripting"]`. `host_permissions` is restricted to the three API hosts (`api.groq.com`, `generativelanguage.googleapis.com`, `api.sarvam.ai`). Content scripts auto-inject only on `gemini.google.com`, `chatgpt.com`, `chat.openai.com`, and `claude.ai`.
- **Key isolation:** API keys are read exclusively in the MV3 service worker, popup, and options page—never returned to content scripts, logged, hardcoded, or transmitted to chat websites. Error details redact key-like strings before display.
- **Extension CSP:** `script-src 'self'; object-src 'self';` — no remote JS execution, analytics, or telemetry.
- **Local Secret Guard:** Regex heuristics detect private key blocks, Groq keys (`gsk_`), OpenAI/secret keys (`sk-`), Google API keys (`AIza`), GitHub tokens, AWS access keys (`AKIA`), Slack tokens, JWTs, credentialed DB URIs (`postgres`/`mongodb`/`mysql`/`redis`), and `.env`-style secret assignments. Heuristic scanning reduces accidental leaks but cannot guarantee 100% recall.
- **Prompt-injection boundary:** `<user_draft>`, `<user_profile>`, and `<conversation_context>` are marked as untrusted reference data in the system prompt, and refined output is never auto-submitted.
- **Storage caveat:** `chrome.storage.local` isolates API keys from webpage JavaScript, **not** from local OS users with access to your browser profile or malicious extensions granted elevated privileges.
- **No prompt history storage:** Drafts and refined prompts are handled in-memory only and are not persisted by the extension.
- **Third-party processing:** When you refine a prompt, the draft (and recent thread turns if enabled), minus locally masked secrets, is sent over HTTPS directly to the provider you configured. Review each provider's data-handling terms—especially Google AI Studio's free tier.

---

## Known Limitations

- **DOM drift on AI chat platforms:** Gemini, ChatGPT, and Claude update their markup periodically. If selectors in `src/content/adapters/*.js` drift or replacement fails verification, PromptRefine keeps your original draft intact and opens the **Preview + Copy** view.
- **Manual live-site verification:** Automated tests run against mock DOMs and mocked `fetch` responses. Testing live authenticated sessions on Gemini, ChatGPT, and Claude requires manual browser verification with your own API key.
- **Local heuristic validation:** `output-validator.js` catches structural, formatting, truncation, duplication, and anchor-loss issues locally, but cannot evaluate deep semantic quality the way a human reviewer can.
- **Free-tier rate limits:** Groq and Gemini enforce changing RPM/TPM/RPD quotas; HTTP 429 responses surface a clear retry message without losing your draft.
- **Unlisted Chrome Web Store status:** Intended for local unpacked installation; no store listing or CI pipeline is configured in this repository.

---

## Contributing

There is no formal `CONTRIBUTING.md` in this repository. If you want to explore, customize, or improve PromptRefine locally:

1. Fork or branch from `main`.
2. Keep the zero-dependency, zero-backend, no-auto-submit constraints intact.
3. Never commit API keys or secrets.
4. Run `npm test` and `node benchmarks/evaluate.mjs` before opening a pull request or sharing changes.
5. For platform DOM selector fixes, update the corresponding file under `src/content/adapters/` and add a matching regression test in `tests/adapters.test.mjs`.

---

## License

No `LICENSE` file is currently present in this repository. Until a license is added by the repository owner, standard copyright applies and all rights remain reserved.
