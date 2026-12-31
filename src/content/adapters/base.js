/**
 * Shared adapter utilities for reading, safely replacing, and verifying text inside
 * modern AI chat inputs (ProseMirror, Quill, custom contenteditable, React textareas).
 *
 * SAFETY GUARANTEE: No helper in this module ever clicks a Send/Submit button or
 * dispatches an Enter keypress.
 */
(function initPromptRefineBase(global) {
  if (global.__PromptRefineAdapters && global.__PromptRefineAdapters.base) {
    return;
  }

  function isElementVisible(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') return false;
    if (el.getAttribute?.('aria-hidden') === 'true') return false;
    const rect = el.getBoundingClientRect();
    // Filter out zero-sized or 1x1 sr-only fallback textareas
    if (rect.width < 20 || rect.height < 16) return false;
    if (typeof global.getComputedStyle === 'function') {
      const style = global.getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0' ||
        style.clip === 'rect(0px, 0px, 0px, 0px)' ||
        style.clipPath === 'inset(100%)'
      ) {
        return false;
      }
    }
    return true;
  }

  function findFirstVisible(selectors, root = global.document, options = {}) {
    if (!root || !Array.isArray(selectors)) return null;
    const preferLast = Boolean(options.preferLast);

    for (const selector of selectors) {
      let nodes;
      try {
        nodes = root.querySelectorAll(selector);
      } catch {
        continue;
      }
      const visible = [];
      for (const node of nodes) {
        if (isElementVisible(node)) visible.push(node);
      }
      if (visible.length === 1) return visible[0];
      if (visible.length > 1) {
        if (!preferLast) return visible[0];
        // Pick the bottom-most visible matching editor (e.g., chat composer below a Canvas doc)
        let best = visible[0];
        let bestBottom = best.getBoundingClientRect().bottom || 0;
        for (let i = 1; i < visible.length; i += 1) {
          const bottom = visible[i].getBoundingClientRect().bottom || 0;
          if (bottom >= bestBottom) {
            best = visible[i];
            bestBottom = bottom;
          }
        }
        return best;
      }
    }
    return null;
  }

  function describeElement(el) {
    if (!el || !el.tagName) return 'unknown';
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : '';
    const cls =
      typeof el.className === 'string' && el.className.trim()
        ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
        : '';
    return `${tag}${id}${cls}`;
  }

  function getSelectionInEditor(el) {
    if (!el) return null;
    const doc = el.ownerDocument || global.document;
    const win = doc?.defaultView || global;

    if (isTextInput(el)) {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        const text = (el.value || '').slice(start, end).trim();
        if (text.length > 0) {
          return { kind: 'textarea', start, end, text };
        }
      }
      return null;
    }

    const selection = win?.getSelection?.();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const common = range.commonAncestorContainer;
    if (!common || (typeof el.contains === 'function' && !el.contains(common))) {
      return null;
    }
    const text = selection.toString().replace(/\u200B/g, '').trim();
    if (!text) return null;
    return {
      kind: 'range',
      range: typeof range.cloneRange === 'function' ? range.cloneRange() : range,
      text,
    };
  }

  function replaceSelectionInEditor(el, selectionInfo, newText) {
    if (!el || !selectionInfo) return { ok: false, strategy: 'none' };
    const text = typeof newText === 'string' ? newText : '';

    if (selectionInfo.kind === 'textarea' && isTextInput(el)) {
      const before = el.value.slice(0, selectionInfo.start);
      const after = el.value.slice(selectionInfo.end);
      const combined = `${before}${text}${after}`;
      const res = replaceViaTextarea(el, combined);
      moveCursorToEnd(el);
      return { ok: res.ok, strategy: 'textarea-selection' };
    }

    if (selectionInfo.kind === 'range' && isContentEditable(el)) {
      const doc = el.ownerDocument || global.document;
      const win = doc?.defaultView || global;
      const selection = win?.getSelection?.();
      if (!selection || !selectionInfo.range) return { ok: false, strategy: 'selection-lost' };

      el.focus?.();
      selection.removeAllRanges();
      selection.addRange(selectionInfo.range);

      // Try execCommand first (preserves rest of ProseMirror/Quill doc + Undo stack)
      if (doc && typeof doc.execCommand === 'function') {
        try {
          doc.execCommand('insertText', false, text);
          dispatchStandardInputEvents(el, text);
          if (readElementText(el).includes(text.slice(0, Math.min(30, text.length)))) {
            return { ok: true, strategy: 'selection-execCommand' };
          }
        } catch {
          // continue to paste
        }
      }

      // Secondary: synthetic paste on the active selection range
      if (typeof global.ClipboardEvent === 'function' && typeof global.DataTransfer === 'function') {
        try {
          const dt = new global.DataTransfer();
          dt.setData('text/plain', text);
          el.dispatchEvent(
            new global.ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: dt,
            })
          );
          if (readElementText(el).includes(text.slice(0, Math.min(30, text.length)))) {
            return { ok: true, strategy: 'selection-paste' };
          }
        } catch {
          // fall through
        }
      }
    }

    return { ok: false, strategy: 'selection-failed' };
  }

  function isTextInput(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toUpperCase();
    return tag === 'TEXTAREA' || (tag === 'INPUT' && (el.type === 'text' || el.type === 'search'));
  }

  function isContentEditable(el) {
    if (!el) return false;
    return el.isContentEditable === true || el.getAttribute?.('contenteditable') === 'true' || el.getAttribute?.('contenteditable') === '';
  }

  /**
   * Detects non-text pills/attachments/chips embedded inside a contenteditable composer
   * so we can avoid destructively wiping them.
   */
  function hasEmbeddedAttachments(el) {
    if (!el || isTextInput(el)) return false;
    try {
      return Boolean(
        el.querySelector('img, svg[data-attachment], [data-mention], [contenteditable="false"]:not(.ProseMirror-trailingBreak)')
      );
    } catch {
      return false;
    }
  }

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'BUTTON']);

  function extractCleanNodeText(node) {
    if (!node) return '';
    // Prefer live innerText first: Chromium computes CSS layout so paragraph breaks work
    // and display:none / script / style elements are excluded automatically.
    if (typeof node.innerText === 'string') {
      const live = node.innerText
        .replace(/\u200B/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (live.length > 0) return live;
    }

    if (typeof node.cloneNode === 'function' && typeof node.querySelectorAll === 'function') {
      const clone = node.cloneNode(true);
      const noisy = clone.querySelectorAll('script, style, noscript, template, svg, button, [aria-hidden="true"]');
      for (const el of noisy) {
        if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
          el.parentNode.removeChild(el);
        }
      }
      return (clone.textContent || '')
        .replace(/\u200B/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
    return (node.textContent || '').replace(/\u200B/g, '').trim();
  }

  /**
   * Smart turn compressor: preserves the opening, high-signal lines (URLs, LeetCode/problem names,
   * headings, objective/goal), and ending so long Stage-1 prompts never lose their exact topic.
   */
  function compressTurnText(text, maxTurnChars = 1150) {
    if (!text || text.length <= maxTurnChars) return text;

    const head = text.slice(0, 340);
    const tail = text.slice(-260);
    const middle = text.slice(340, Math.max(340, text.length - 260));
    const signalRegex = /(https?:\/\/\S+|leetcode|hackerrank|codeforces|problem\b|objective\b|goal\b|task\b|^\s*#{1,3}\s+)/i;

    const picked = [];
    let pickedLen = 0;
    for (const line of middle.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || !signalRegex.test(trimmed)) continue;
      if (pickedLen + trimmed.length > 480) break;
      picked.push(trimmed.slice(0, 180));
      pickedLen += trimmed.length + 1;
    }

    if (picked.length > 0) {
      return `${head}\n…\n${picked.join('\n')}\n…\n${tail}`;
    }
    return `${text.slice(0, Math.floor(maxTurnChars * 0.6))}\n…\n${text.slice(-Math.floor(maxTurnChars * 0.35))}`;
  }

  /**
   * Collects only the last few visible chat turns (bounded by maxChars) purely in-memory
   * so follow-up drafts like "give me the code in cpp" resolve against the active thread.
   * Never stores or scrapes the full history.
   */
  function readRecentContext(turnConfigs, options = {}) {
    const doc = options.root || global.document;
    const maxTurns = options.maxTurns || 4;
    const maxChars = options.maxChars || 2800;
    const maxTurnChars = options.maxTurnChars || 1150;
    if (!doc || !Array.isArray(turnConfigs) || turnConfigs.length === 0) return '';

    const collected = [];

    for (const cfg of turnConfigs) {
      let nodes;
      try {
        nodes = doc.querySelectorAll(cfg.selector);
      } catch {
        continue;
      }
      if (!nodes || nodes.length === 0) continue;

      const list = Array.from(nodes);
      // Take tail slice first to avoid walking huge histories
      const tail = list.slice(Math.max(0, list.length - maxTurns));
      for (const node of tail) {
        // Avoid nested duplicate matches inside already-collected parent elements
        if (collected.some((c) => c.node && typeof c.node.contains === 'function' && (c.node.contains(node) || node.contains(c.node)))) {
          continue;
        }
        const text = extractCleanNodeText(node);
        if (!text) continue;
        const role =
          typeof cfg.getRole === 'function'
            ? cfg.getRole(node)
            : cfg.role || 'context';
        collected.push({ node, role, text: compressTurnText(text, maxTurnChars) });
      }

      if (collected.length > 0 && cfg.stopOnMatch !== false) {
        break;
      }
    }

    if (collected.length === 0) return '';

    // Keep the last `maxTurns` messages within `maxChars` budget (newest preserved)
    const recent = collected.slice(-maxTurns);
    const formatted = [];
    let total = 0;

    for (let i = recent.length - 1; i >= 0; i -= 1) {
      const label = recent[i].role === 'user' ? 'User' : recent[i].role === 'assistant' ? 'Assistant' : 'Turn';
      const entry = `${label}: ${recent[i].text}`;
      if (total + entry.length > maxChars && formatted.length > 0) break;
      const clipped = entry.length > maxChars ? entry.slice(entry.length - maxChars) : entry;
      formatted.unshift(clipped);
      total += clipped.length + 2;
    }

    return formatted.join('\n\n').trim();
  }

  /**
   * Reads plain text preserving paragraph/line breaks from both textareas and rich editors.
   */
  function readElementText(el) {
    if (!el) return '';
    if (isTextInput(el)) {
      return typeof el.value === 'string' ? el.value : '';
    }

    // Prefer innerText when available in real browsers because it preserves visual line breaks
    // across ProseMirror <p> and Quill <p>/<br> blocks reliably.
    if (typeof el.innerText === 'string') {
      const normalized = el.innerText
        .replace(/\u200B/g, '') // zero-width space used by some editors
        .replace(/\r\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (normalized.length > 0) return normalized;
    }

    // Structural fallback (also used in headless DOM environments)
    if (el.childNodes && el.childNodes.length > 0) {
      const lines = [];
      for (const node of el.childNodes) {
        const tag = node.tagName ? node.tagName.toUpperCase() : '';
        if (SKIP_TAGS.has(tag)) continue;
        if (tag === 'P' || tag === 'DIV' || tag === 'LI') {
          lines.push((node.textContent || '').replace(/\u200B/g, ''));
        } else if (tag === 'BR') {
          lines.push('');
        } else {
          const text = (node.textContent || '').replace(/\u200B/g, '');
          if (text) lines.push(text);
        }
      }
      const joined = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
      if (joined.length > 0) return joined;
    }

    return (el.textContent || '').replace(/\u200B/g, '').trim();
  }

  function normalizeForCompare(str) {
    return (str || '')
      .replace(/\u200B/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function verifyReplacement(el, expectedText) {
    const actual = readElementText(el);
    const normExpected = normalizeForCompare(expectedText);
    const normActual = normalizeForCompare(actual);

    if (!normExpected) {
      return { ok: normActual.length === 0, actual };
    }
    if (normActual === normExpected) {
      return { ok: true, actual };
    }
    // Some rich editors strip trailing punctuation or alter whitespace inside paragraphs;
    // verify high overlap at start and end without accepting empty/stale drafts.
    const prefix = normExpected.slice(0, Math.min(40, normExpected.length));
    const suffix = normExpected.slice(Math.max(0, normExpected.length - 40));
    const lenRatio = normActual.length / Math.max(1, normExpected.length);
    const ok = normActual.includes(prefix) && normActual.includes(suffix) && lenRatio >= 0.85 && lenRatio <= 1.15;
    return { ok, actual };
  }

  function dispatchStandardInputEvents(el, text) {
    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: text,
        })
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function selectAllContentEditable(el) {
    const doc = el.ownerDocument || global.document;
    const win = doc.defaultView || global;
    const selection = win.getSelection?.();
    if (!selection || !doc.createRange) return false;

    const range = doc.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
    return true;
  }

  function replaceViaTextarea(el, text) {
    el.focus?.();
    const proto =
      el.tagName?.toUpperCase() === 'TEXTAREA'
        ? global.HTMLTextAreaElement?.prototype
        : global.HTMLInputElement?.prototype;
    const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
    if (setter) {
      setter.call(el, text);
    } else {
      el.value = text;
    }
    dispatchStandardInputEvents(el, text);
    return verifyReplacement(el, text);
  }

  function replaceViaPasteEvent(el, text) {
    if (typeof global.ClipboardEvent !== 'function' || typeof global.DataTransfer !== 'function') {
      return { ok: false };
    }
    try {
      selectAllContentEditable(el);
      const dt = new global.DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvent = new global.ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      el.dispatchEvent(pasteEvent);
      return verifyReplacement(el, text);
    } catch {
      return { ok: false };
    }
  }

  function replaceViaExecCommand(el, text) {
    const doc = el.ownerDocument || global.document;
    if (!doc || typeof doc.execCommand !== 'function') return { ok: false };
    try {
      selectAllContentEditable(el);
      doc.execCommand('insertText', false, text);
      dispatchStandardInputEvents(el, text);
      return verifyReplacement(el, text);
    } catch {
      return { ok: false };
    }
  }

  function replaceViaParagraphNodes(el, text) {
    const doc = el.ownerDocument || global.document;
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const p = doc.createElement('p');
      if (line.length > 0) {
        p.appendChild(doc.createTextNode(line));
      } else {
        p.appendChild(doc.createElement('br'));
      }
      el.appendChild(p);
    }
    dispatchStandardInputEvents(el, text);
    return verifyReplacement(el, text);
  }

  function moveCursorToEnd(el) {
    try {
      const doc = el.ownerDocument || global.document;
      const win = doc.defaultView || global;
      if (isTextInput(el) && typeof el.setSelectionRange === 'function') {
        const len = el.value.length;
        el.setSelectionRange(len, len);
        return;
      }
      const selection = win.getSelection?.();
      if (selection && doc.createRange) {
        const range = doc.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } catch {
      // Non-critical cursor positioning error
    }
  }

  /**
   * Safely replaces text inside a textarea or contenteditable editor using ordered fallbacks.
   * Never mutates unrelated nodes or submits the form.
   */
  function replaceElementText(el, newText, options = {}) {
    if (!el) return { ok: false, strategy: 'none', error: 'No input element found.' };
    const text = typeof newText === 'string' ? newText : '';

    if (isTextInput(el)) {
      const res = replaceViaTextarea(el, text);
      moveCursorToEnd(el);
      return { ok: res.ok, strategy: 'textarea-setter' };
    }

    if (!isContentEditable(el)) {
      return { ok: false, strategy: 'unsupported', error: 'Element is not editable.' };
    }

    el.focus?.();

    const preferredOrder = options.preferredOrder || ['execCommand', 'paste', 'dom'];

    for (const strategy of preferredOrder) {
      let res = { ok: false };
      if (strategy === 'paste') {
        res = replaceViaPasteEvent(el, text);
      } else if (strategy === 'execCommand') {
        res = replaceViaExecCommand(el, text);
      } else if (strategy === 'dom') {
        res = replaceViaParagraphNodes(el, text);
      }
      if (res.ok) {
        moveCursorToEnd(el);
        return { ok: true, strategy };
      }
    }

    return { ok: false, strategy: 'exhausted', error: 'Could not verify text replacement inside editor.' };
  }

  /**
   * Helper to build consistent platform adapters.
   */
  function createAdapter(config) {
    return {
      id: config.id,
      name: config.name,
      matchesHost(hostname = global.location?.hostname || '') {
        return config.hosts.some((h) => hostname === h || hostname.endsWith(`.${h}`));
      },
      findInput() {
        // Always respect the user's currently focused editable element if it matches this platform
        const active = global.document?.activeElement;
        if (active && isElementVisible(active) && typeof active.matches === 'function') {
          for (const selector of config.selectors) {
            try {
              if (active.matches(selector)) return active;
            } catch {
              // ignore invalid selector
            }
          }
        }
        return findFirstVisible(config.selectors, global.document, { preferLast: Boolean(config.preferLast) });
      },
      readText(el = this.findInput()) {
        return readElementText(el);
      },
      getSelection(el = this.findInput()) {
        return getSelectionInEditor(el);
      },
      replaceSelection(el, selectionInfo, text) {
        return replaceSelectionInEditor(el, selectionInfo, text);
      },
      describe(el = this.findInput()) {
        return describeElement(el);
      },
      getRecentContext(options = {}) {
        return readRecentContext(config.contextSelectors || [], options);
      },
      hasAttachments(el = this.findInput()) {
        return hasEmbeddedAttachments(el);
      },
      replaceText(el, text) {
        return replaceElementText(el, text, { preferredOrder: config.preferredOrder });
      },
      verifyText(el, expectedText) {
        return verifyReplacement(el, expectedText);
      },
      getAnchorRect(el = this.findInput()) {
        if (!el || typeof el.getBoundingClientRect !== 'function') return null;
        return el.getBoundingClientRect();
      },
    };
  }

  global.__PromptRefineAdapters = global.__PromptRefineAdapters || {};
  global.__PromptRefineAdapters.base = {
    isElementVisible,
    findFirstVisible,
    describeElement,
    getSelectionInEditor,
    replaceSelectionInEditor,
    isTextInput,
    isContentEditable,
    hasEmbeddedAttachments,
    readElementText,
    readRecentContext,
    replaceElementText,
    verifyReplacement,
    normalizeForCompare,
    createAdapter,
  };
  global.__PromptRefineAdapters.list = global.__PromptRefineAdapters.list || [];
})(globalThis);
