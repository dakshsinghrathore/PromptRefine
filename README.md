<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg" />
    <img src="assets/logo-dark.svg" alt="PromptRefine" width="380" />
  </picture>
</h1>

<p align="center">
  <strong>Turn rough drafts into clear prompts, right inside ChatGPT, Claude, Gemini and Grok.</strong>
</p>

PromptRefine is a Chromium extension that rewrites your draft in the chat box, so you spend fewer turns correcting the model. It **never presses Send**, and you can undo any change. It has no backend of its own: you bring an API key, and your browser calls that provider directly.

![PromptRefine demo](assets/demo.gif)

*Captured in Brave on Google Gemini using the installed PromptRefine extension (trimmed and sped up, with the masked API key field blurred).*

## Example

**You type:**

> my react app crashes with TypeError undefined is not a function in useEffect fix it

**You get** (illustrative):

> **Objective:** Identify the root cause of the `TypeError: undefined is not a function` inside `useEffect` in my React application and provide a minimal fix.
> **Context:** `[paste the relevant component/useEffect code and React version]`
> **Constraints:** Preserve existing behavior; do not refactor unrelated code.
> **Output:** 1) Root cause, 2) Minimal patch, 3) Quick check to confirm the error is resolved.

## Features

- **Three modes:** Quick, Detailed (default) and Engineering.
- **Task-aware:** adapts to debugging, learning, research, writing, planning and more.
- **Asks instead of guessing:** up to 3 optional questions when a new chat's draft is ambiguous.
- **Follows the conversation:** can use up to the last 4 visible turns on Gemini, ChatGPT and Claude (filtered to drop unrelated prior instructions) to understand follow-ups.
- **Catches secrets:** warns you about likely API keys and tokens in your draft, personal profile and clarification answers before anything is sent.
- **Keeps your work safe:** if a request or replacement fails, your draft stays as it was.

## Install

No build step and no `npm install`.

1. Clone the repository:
   ```bash
   git clone https://github.com/dakshsinghrathore/PromptRefine.git
   ```
2. Open `chrome://extensions/` (or `brave://extensions/`, `edge://extensions/`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the `PromptRefine` folder.
5. Pin the extension to your toolbar.

To update, pull the latest code, click **Reload** on the extension card and refresh your open chat tabs.

## Add an API key

You need one key from any provider below.

| Provider | Cost | Default model |
| :--- | :--- | :--- |
| [Groq](https://console.groq.com/keys) (default) | Free tier | `openai/gpt-oss-20b` |
| [Google Gemini](https://aistudio.google.com/apikey) | Free tier | `gemini-3.5-flash-lite` |
| [Sarvam AI](https://dashboard.sarvam.ai) | ₹100 one-time signup credits | `sarvam-105b` |

Open the popup, go to **Providers**, choose a provider, paste your key, click **Save**, then **Test Connection**.

## Use

Write a draft, then refine it in any of these ways:

- Press `Alt+Shift+P` (change it at `chrome://extensions/shortcuts`; the UI updates to show your active binding)
- Click the floating **Refine** button beside the chat box
- Click **Refine Draft** in the popup
- Right-click the text and choose **Refine prompt with PromptRefine**

PromptRefine always refines and replaces the entire draft inside the chat box (even if part of it is selected), then selects the refined text so you can immediately accept, type over, or clear it with Backspace. On other websites, trigger PromptRefine manually.

| After refining | What it does |
| :--- | :--- |
| **Restore Original** | Restores your exact original draft and selects it (`Ctrl+Z` may also work where the editor supports it) |
| **Copy** | Copies the refined prompt |
| **Diff** | Shows original and refined text, with any quality warnings |
| **Deeper** | Redoes the refinement in Engineering mode |

Press `Esc` to close a panel. If your draft contains attachments or mentions, you get a preview to copy instead of an in-place replacement.

The **Options** page lets you save a short profile (your stack, skill level and so on) to apply to every refinement.

## Privacy

**Sent to your chosen provider:**

- Your draft
- Recent chat turns, if thread context is on (default)
- Your profile, if you set one
- Your answers to clarifying questions

**Secrets:** when Secret Guard finds a likely secret in your draft, personal profile, or clarification answers, you choose **Mask & Refine**, **Send Unmasked** or **Cancel**. Secrets found in chat history are masked automatically, and saving a probable secret into your profile is blocked on the Options page. Detection is pattern-based and can miss things, so don't rely on it completely.

**Stored in your browser:** API keys and settings. Keys are never exposed to chat websites. By default they persist in `chrome.storage.local` (not encrypted at rest against local OS access); turn on **Session-only API keys** under **Providers** to keep them in RAM-only `chrome.storage.session` (cleared when the browser closes). Prompts are not saved, and there is no analytics or telemetry.

Check your provider's data terms. On Gemini's free tier, Google may use prompts to improve its products.

## Limitations

- Chat sites change their markup often. If replacement fails, you get a preview to copy.
- Thread context extraction is not yet enabled on Grok.
- Free tiers have rate limits. Wait and retry if you hit one.
- Not on the Chrome Web Store.

## Development

Tests are run on Node.js 20 or later and need no third-party packages.

```bash
npm test                          # unit and security checks
node benchmarks/evaluate.mjs      # offline benchmark, no API calls
```

See [Architecture](docs/ARCHITECTURE.md) for how it works, mode settings, live benchmarking and project layout.

When changing code, keep it dependency-free, backend-free and free of auto-submit. Never commit API keys.

## License

[MIT](LICENSE) © 2026-2027 dakshsinghrathore
