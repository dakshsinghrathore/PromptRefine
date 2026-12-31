<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg" />
    <img alt="PromptRefine — Raw Input to Precision Prompts" src="assets/logo-dark.svg" width="380" />
  </picture>
</p>

# PromptRefine — Personal AI Prompt Refiner (Chrome Extension)

A lightweight, **₹0 operational cost**, local-only **Manifest V3** Chrome extension that rewrites rough, unstructured drafts into clear, intent-preserving prompts directly inside **Google Gemini**, **ChatGPT**, and **Claude**—with **Undo**, **Copy**, **Diff**, **clarifying questions**, and **local secret scanning**.

> **Core Safety Rule:** PromptRefine **never** automatically submits a prompt or clicks Send. You always stay in full control.

---

## Features

- **Cross-platform adapters:** Dedicated DOM adapters for **Google Gemini** (`gemini.google.com`), **ChatGPT** (`chatgpt.com`, `chat.openai.com`), and **Claude** (`claude.ai`), plus an on-demand **generic fallback** via `activeTab` when triggered on other sites (e.g., Perplexity, DeepSeek).
- **Dual activation:** Keyboard shortcut **`Alt+Shift+P`** or an unobtrusive floating **Refine** button anchored near the composer (Shadow DOM isolated).
- **Intelligent, task-aware refinement (not grammar polishing):**
  - Detects task category (software architecture, coding, debugging, code review, security audit, performance, API integration, DSA, learning, tutorial, interview prep, research, product comparison, market research, writing, planning, brainstorming).
  - Supports **Auto**, **Standard**, and **Reasoning / Spec** target modes (Reasoning mode strips `"think step-by-step"` fluff and fake personas).
  - Keeps simple prompts simple; returns **`no_op`** when a draft is already clear.
  - Asks up to **3 clickable clarifying questions** when critical context is missing instead of inventing assumptions.
- **Undo, Diff, Copy & Edit Protection:** Restores your exact original draft with one click (and warns before overwriting if you edited the refined prompt after insertion).
- **Attachment safety:** Detects inline images/chips inside rich composers and falls back to **Preview + Copy** instead of destructively wiping them.
- **Client-side Secret Guard:** Scans drafts locally for API keys, JWTs, private key blocks, DB URIs, and `.env` secrets. Lets you **Mask & Refine** (restored locally afterward), **Send Unmasked**, or **Cancel**.
- **Zero backend, zero build step, zero telemetry:** Pure vanilla JavaScript ES Modules + classic isolated-world content scripts.

---

## Project Structure

```text
PromptRefine/
  manifest.json
  package.json                    # Only for running `npm test` (zero dependencies)
  README.md
  assets/
    icon16.png, icon32.png, icon48.png, icon128.png
    logo.svg, logo-dark.svg, logo-light.svg
    logo-mono-dark.svg, logo-mono-light.svg
  src/
    background/
      service-worker.js           # API calls, context menu, commands, secret gate
    content/
      content.js                  # Shadow DOM UI, Undo/Diff/Clarify, edit protection
      adapters/
        base.js                   # Safe read, layered replace (paste/execCommand/dom), verify
        gemini.js                 # Google Gemini (rich-textarea / Quill)
        chatgpt.js                # ChatGPT (ProseMirror / textarea)
        claude.js                 # Claude (ProseMirror)
        generic.js                # On-demand fallback for other sites
    core/
      constants.js                # Verified providers, models, defaults, limits
      errors.js                   # Standardized errors + key-redacting sanitizer
      storage.js                  # chrome.storage.local wrapper (never syncs keys)
      secret-guard.js             # Heuristic secret scanner & reversible redaction
      prompt-classifier.js        # Zero-cost task category & triviality heuristic
      refinement-engine.js        # Engineered system prompt, JSON schema, parser
      providers/
        index.js                  # Provider registry
        groq.js                   # Default: Groq free tier
        gemini.js                 # Optional: Google Gemini API free tier
        sarvam.js                 # Optional: Sarvam AI (₹100 one-time credits)
    popup/
      popup.html, popup.css, popup.js
    options/
      options.html, options.css, options.js
    styles/
      floating-button.css
  tests/
    *.test.mjs                    # Node built-in test runner suite (no npm install needed)
```

---

## Free-Tier API Setup (Verified Dec 2026)

You only need **one** provider key:

1. **Groq (Default & Recommended — Free Tier, No Credit Card):**
   - Create a key at [console.groq.com/keys](https://console.groq.com/keys).
   - Endpoint: `https://api.groq.com/openai/v1/chat/completions` (`Authorization: Bearer`).
   - Free-tier models configured:
     - `openai/gpt-oss-20b` *(default, fast reasoning with `reasoning_effort: "low"`)*
     - `openai/gpt-oss-120b` *(stronger reasoning)*
     - `llama-3.1-8b-instant` *(ultra-fast non-reasoning)*
   - Note: Groq applies organization-level free-tier caps (typically ~10 RPM / 100 RPD per model, 8,000 TPM / 200,000 TPD — verify live caps in Groq Console).

2. **Google Gemini API (Optional — Free Tier via Google AI Studio):**
   - Create a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
   - Endpoint: `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` (`x-goog-api-key` header, never in query URL).
   - Models configured: `gemini-3.5-flash-lite` *(default)* and `gemini-3.8-flash` *(stricter free cap)*. (`gemini-2.5-flash` is deprecated and auto-routed by Google to `gemini-3.5-flash-lite`.)
   - **Privacy caveat:** Google states free-tier prompts may be used to improve its products.

3. **Sarvam AI (Optional — ₹100 One-Time Signup Credits, NOT Recurring Free):**
   - Create a key at [dashboard.sarvam.ai](https://dashboard.sarvam.ai).
   - Endpoint: `https://api.sarvam.ai/v2/chat/completions` (`api-subscription-key` header).
   - Model configured: `sarvam-105b` (128K context, strong Indian-language support).
   - Returns **HTTP 402** once the ₹100 signup credits are exhausted.

---

## Install in Chrome (Load Unpacked)

1. Open Chrome and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked**.
4. Select this `PromptRefine` folder (`manifest.json` must be directly inside it).
5. Pin **PromptRefine** to the toolbar, click its icon, paste your **Groq** (or Gemini/Sarvam) API key, click **Save**, then click **Test Connection**.
6. Open **Google Gemini**, **ChatGPT**, or **Claude**, type a rough prompt, and press **`Alt+Shift+P`** (or click the floating **Refine** button).

### Changing the Keyboard Shortcut

1. Open `chrome://extensions/shortcuts` (or click **Change** inside the PromptRefine popup).
2. Find **PromptRefine → Refine the current prompt draft in-place**.
3. Set your preferred shortcut if `Alt+Shift+P` conflicts with your OS or another extension.

---

## Running Automated Tests

Requires Node.js 20+ (tested on Node v24.12.0). Zero `npm install` needed:

```powershell
node --test tests/*.test.mjs
```

---

## Security & Privacy Notes

- **Minimum permissions:** `host_permissions` is restricted strictly to the 3 API endpoints (`api.groq.com`, `generativelanguage.googleapis.com`, `api.sarvam.ai`). Content scripts run only on `gemini.google.com`, `chatgpt.com`, `chat.openai.com`, and `claude.ai`. Other sites are accessed only on-demand via `activeTab` when you invoke `Alt+Shift+P` or the right-click menu.
- **No API keys in page contexts:** Keys are read exclusively in the MV3 service worker and popup; they are never returned to content scripts, logged, or hardcoded.
- **Storage caveat:** `chrome.storage.local` isolates keys from websites, **not** from someone with local OS access to your Chrome profile or a malicious extension granted broad privileges.
- **Third-party processing:** When you press Refine, your draft (minus locally masked secrets) is sent over HTTPS to the provider you configured.

---

## Known Limitations & Maintenance

- Because Gemini, ChatGPT, and Claude frequently update their web UIs, DOM selectors inside `src/content/adapters/*.js` may occasionally drift. If automatic insertion fails, PromptRefine keeps your original draft untouched and opens the **Preview + Copy** diff view.
- Live logged-in browser testing on Gemini/ChatGPT/Claude requires manual user authentication (not automated in unit tests).
