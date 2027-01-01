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
      if (res.ok && typeof el.setSelectionRange === 'function') {
        const endPos = selectionInfo.start + text.length;
        try {
          el.setSelectionRange(endPos, endPos);
        } catch {
          // ignore
        }
      }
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
   * Detects framework-managed rich editors (Quill / ProseMirror) that own an internal
   * document model (Delta / Node tree) where destructive DOM wipes trigger async resets.
   */
  function isFrameworkEditor(el) {
    if (!el) return false;
    const cls = el.classList;
    if (cls?.contains?.('ql-editor') || cls?.contains?.('ProseMirror')) return true;
    if (typeof el.closest === 'function') {
      try {
        if (el.closest('rich-textarea, .ql-container, .ProseMirror')) return true;
      } catch {
        // ignore invalid selector environments
      }
    }
    return false;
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
   * Reads text preserving exact line breaks, formatting-relevant whitespace, punctuation,
   * and special characters. Strips only editor-internal zero-width spaces (\u200B) and
   * normalizes CRLF -> LF.
   */
  function readElementText(el) {
    if (!el) return '';
    if (isTextInput(el)) {
      return typeof el.value === 'string' ? el.value.replace(/\r\n/g, '\n') : '';
    }

    // Prefer innerText when available in real browsers because it preserves visual line breaks
    // across ProseMirror <p> and Quill <p>/<br> blocks reliably.
    if (typeof el.innerText === 'string') {
      const normalized = el.innerText
        .replace(/\u200B/g, '') // zero-width space used by Quill/ProseMirror
        .replace(/\r\n/g, '\n')
        // Quill appends a single trailing newline for its sentinel <br> at the end of an editor
        .replace(/\n$/, '');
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
      const joined = lines.join('\n').replace(/\r\n/g, '\n');
      // If the only node was an empty sentinel <p><br></p> / <br>, treat as empty
      if (joined.trim().length > 0) return joined;
    }

    return (el.textContent || '').replace(/\u200B/g, '').replace(/\r\n/g, '\n');
  }

  function normalizeForCompare(str) {
    return (str || '')
      .replace(/\u200B/g, '')
      .replace(/\r\n/g, '\n')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Strict replacement verifier: catches appended/duplicated text (e.g., original + refined)
   * that looser `.includes()` checks could falsely accept!
   */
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
    // Allow only tiny whitespace/punctuation normalization by rich editors while strictly
    // requiring matching start AND end AND near-identical length (never allows old+new!).
    const edgeLen = Math.min(40, normExpected.length);
    const prefix = normExpected.slice(0, edgeLen);
    const suffix = normExpected.slice(Math.max(0, normExpected.length - edgeLen));
    const maxDelta = Math.max(4, Math.ceil(normExpected.length * 0.03));
    const ok =
      normActual.startsWith(prefix) &&
      normActual.endsWith(suffix) &&
      Math.abs(normActual.length - normExpected.length) <= maxDelta;
    return { ok, actual };
  }

  function dispatchSelectionChange(doc) {
    try {
      doc?.dispatchEvent?.(new Event('selectionchange'));
    } catch {
      // ignore in restricted environments
    }
  }

  function dispatchStandardInputEvents(el, text, inputType = 'insertReplacementText') {
    try {
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType,
          data: text,
        })
      );
    } catch {
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function focusEditorWithoutScroll(el) {
    if (!el || typeof el.focus !== 'function') return;
    const doc = el.ownerDocument || global.document;
    if (doc && doc.activeElement === el) return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  /**
   * Selects ALL text inside the target editor using native browser Selection/Range APIs.
   * Behaves like native Ctrl+A / Cmd+A (single Backspace clears; typing replaces immediately).
   * Never selects outside the target editor.
   */
  function selectAllText(el) {
    if (!el) return { ok: false };
    const doc = el.ownerDocument || global.document;
    const win = doc?.defaultView || global;

    focusEditorWithoutScroll(el);

    if (isTextInput(el)) {
      const len = typeof el.value === 'string' ? el.value.length : 0;
      try {
        if (typeof el.setSelectionRange === 'function') {
          el.setSelectionRange(0, len);
          dispatchSelectionChange(doc);
          const ok =
            typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number'
              ? el.selectionStart === 0 && el.selectionEnd === len
              : true;
          return { ok, length: len };
        }
        if (typeof el.select === 'function') {
          el.select();
          dispatchSelectionChange(doc);
          return { ok: true, length: len };
        }
      } catch {
        try {
          el.select?.();
          return { ok: true, length: len };
        } catch {
          return { ok: false };
        }
      }
      return { ok: false };
    }

    if (!isContentEditable(el)) return { ok: false };
    const selection = win?.getSelection?.();
    if (!selection || !doc?.createRange) return { ok: false };

    // Prefer Chromium's native selectAll when focused so selection aligns with text offsets
    // (matching real Ctrl+A rather than wrapping raw <p> containers in Quill/ProseMirror).
    if (typeof doc.execCommand === 'function') {
      try {
        const okCmd = doc.execCommand('selectAll', false, null);
        if (okCmd && selection.rangeCount > 0) {
          const ancestor = selection.getRangeAt(0).commonAncestorContainer;
          const contained =
            ancestor === el ||
            (typeof el.contains === 'function' ? el.contains(ancestor) : true);
          const hasText = normalizeForCompare(readElementText(el)).length > 0;
          const selText = typeof selection.toString === 'function' ? selection.toString() : '';
          if (contained && (!hasText || !selection.isCollapsed || normalizeForCompare(selText).length > 0)) {
            dispatchSelectionChange(doc);
            return { ok: true };
          }
        }
      } catch {
        // fall through to Range API
      }
    }

    try {
      const range = doc.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      dispatchSelectionChange(doc);

      if (selection.rangeCount === 0) return { ok: false };
      const ancestor = selection.getRangeAt(0).commonAncestorContainer;
      const contained =
        ancestor === el ||
        (typeof el.contains === 'function' ? el.contains(ancestor) : true);
      return { ok: contained };
    } catch {
      return { ok: false };
    }
  }

  function selectAllContentEditable(el) {
    return selectAllText(el).ok;
  }

  /**
   * Explicitly clears a contenteditable editor before Phase-2 retry insertion.
   * For framework editors (Quill / ProseMirror), never wipes raw DOM nodes to zero children,
   * because removing the sentinel <p><br></p> can desync the editor model and wipe async.
   */
  function clearContentEditable(el, options = {}) {
    const allowDomWipe = options.allowDomWipe !== false && !isFrameworkEditor(el);
    const doc = el.ownerDocument || global.document;
    focusEditorWithoutScroll(el);
    selectAllContentEditable(el);

    if (doc && typeof doc.execCommand === 'function') {
      try {
        doc.execCommand('delete', false, null);
        dispatchSelectionChange(doc);
        if (normalizeForCompare(readElementText(el)) === '') {
          return true;
        }
      } catch {
        // fall through
      }
    }

    if (!allowDomWipe) {
      return normalizeForCompare(readElementText(el)) === '';
    }

    // Last-resort DOM wipe (strictly inside plain non-framework contenteditable)
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
    el.classList?.add?.('ql-blank');
    dispatchSelectionChange(doc);
    return normalizeForCompare(readElementText(el)) === '';
  }

  /**
   * Attempts native single-step Undo (identical to Ctrl+Z / Cmd+Z) and verifies strictly
   * that the editor now matches expectedText. Keeps Quill/ProseMirror Delta stacks intact.
   */
  function tryNativeUndo(el, expectedText) {
    if (!el) return { ok: false, strategy: 'none' };
    const doc = el.ownerDocument || global.document;
    if (!doc || typeof doc.execCommand !== 'function') {
      return { ok: false, strategy: 'undo-unsupported' };
    }
    focusEditorWithoutScroll(el);
    try {
      doc.execCommand('undo', false, null);
    } catch {
      return { ok: false, strategy: 'undo-error' };
    }
    if (verifyReplacement(el, expectedText).ok) {
      return { ok: true, strategy: 'native-undo' };
    }
    return { ok: false, strategy: 'undo-mismatch' };
  }

  function replaceViaTextarea(el, text) {
    const doc = el.ownerDocument || global.document;
    focusEditorWithoutScroll(el);

    // 1. Try native execCommand first so Ctrl+Z / Cmd+Z undoes the whole replacement atomically
    if (doc && typeof doc.execCommand === 'function') {
      try {
        const len = typeof el.value === 'string' ? el.value.length : 0;
        if (typeof el.setSelectionRange === 'function') {
          el.setSelectionRange(0, len);
        } else {
          el.select?.();
        }
        const okCmd = doc.execCommand('insertText', false, text);
        if (okCmd && verifyReplacement(el, text).ok) {
          return { ok: true, strategy: 'textarea-execCommand', atomic: true };
        }
      } catch {
        // fall through to prototype setter
      }
    }

    // 2. Native prototype setter fallback (syncs React/Vue controlled state reliably)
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
    dispatchStandardInputEvents(el, text, 'insertReplacementText');
    const res = verifyReplacement(el, text);
    return { ok: res.ok, strategy: 'textarea-setter', atomic: false };
  }

  function dispatchSyntheticPaste(el, text) {
    if (typeof global.ClipboardEvent !== 'function' || typeof global.DataTransfer !== 'function') {
      return { dispatched: false, defaultPrevented: false };
    }
    const dt = new global.DataTransfer();
    dt.setData('text/plain', text);
    const pasteEvent = new global.ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    el.dispatchEvent(pasteEvent);
    return { dispatched: true, defaultPrevented: Boolean(pasteEvent.defaultPrevented) };
  }

  function hasInsertedCandidateText(beforeText, afterText, expectedText) {
    const normBefore = normalizeForCompare(beforeText);
    const normAfter = normalizeForCompare(afterText);
    const normExpected = normalizeForCompare(expectedText);
    if (!normExpected || !normAfter || normAfter === normBefore) return false;
    const probe = normExpected.slice(0, Math.min(32, normExpected.length));
    return normAfter.includes(probe);
  }

  /**
   * Observes synchronous beforeinput/input signals while invoking a single DOM edit strategy.
   * Modern framework editors (Quill/ProseMirror/Angular rich-textarea) may call preventDefault()
   * on beforeinput or emit input and commit the DOM mutation asynchronously; detecting that keeps
   * us from firing a competing second strategy (execCommand + paste) that causes double-paste.
   */
  function trackEditorActivity(el, fn) {
    const doc = el?.ownerDocument || global.document;
    let beforeInputPrevented = false;
    let inputFired = false;

    const onBeforeInput = (ev) => {
      if (ev?.defaultPrevented) beforeInputPrevented = true;
    };
    const onInput = () => {
      inputFired = true;
    };

    const targets = [];
    for (const t of [el, doc]) {
      if (t && typeof t.addEventListener === 'function' && !targets.includes(t)) {
        t.addEventListener('beforeinput', onBeforeInput);
        t.addEventListener('input', onInput);
        targets.push(t);
      }
    }

    let value;
    try {
      value = fn();
    } finally {
      for (const t of targets) {
        if (typeof t.removeEventListener === 'function') {
          t.removeEventListener('beforeinput', onBeforeInput);
          t.removeEventListener('input', onInput);
        }
      }
    }

    return { value, beforeInputPrevented, inputFired };
  }

  function replaceViaPasteEvent(el, text, { atomic = true, beforeText = '' } = {}) {
    if (typeof global.ClipboardEvent !== 'function' || typeof global.DataTransfer !== 'function') {
      return { ok: false, pending: false, mutated: false };
    }
    try {
      focusEditorWithoutScroll(el);
      selectAllContentEditable(el);
      const activity = trackEditorActivity(el, () => dispatchSyntheticPaste(el, text));
      const dispatch = activity.value;
      if (!dispatch.dispatched) return { ok: false, pending: false, mutated: false };
      const res = verifyReplacement(el, text);
      if (res.ok) return { ok: true, atomic, pending: false, mutated: true };
      const textChanged = normalizeForCompare(res.actual) !== normalizeForCompare(beforeText);
      const mutated = hasInsertedCandidateText(beforeText, res.actual, text);
      // If the editor called preventDefault(), fired beforeinput/input, or changed the text at all,
      // it claimed the paste (possibly flushing async on Quill/ProseMirror).
      // NEVER dispatch a second strategy or clear+retry on top of a claimed paste!
      const claimed =
        dispatch.defaultPrevented ||
        activity.beforeInputPrevented ||
        activity.inputFired ||
        textChanged ||
        mutated;
      return { ok: false, atomic, pending: claimed, mutated: mutated || textChanged };
    } catch {
      return { ok: false, pending: false, mutated: false };
    }
  }

  function replaceViaExecCommand(el, text, { atomic = true, beforeText = '' } = {}) {
    const doc = el.ownerDocument || global.document;
    if (!doc || typeof doc.execCommand !== 'function') return { ok: false, pending: false, mutated: false };
    try {
      focusEditorWithoutScroll(el);
      selectAllContentEditable(el);
      const activity = trackEditorActivity(el, () => Boolean(doc.execCommand('insertText', false, text)));
      const res = verifyReplacement(el, text);
      if (res.ok) {
        if (text.length > 0) el.classList?.remove?.('ql-blank');
        return { ok: true, atomic, pending: false, mutated: true };
      }
      const textChanged = normalizeForCompare(res.actual) !== normalizeForCompare(beforeText);
      const mutated = hasInsertedCandidateText(beforeText, res.actual, text);
      // On framework editors (Quill/ProseMirror/rich-textarea), execCommand returning true or
      // firing a prevented beforeinput / input event means the editor may commit asynchronously;
      // STOP immediately so fallback paste NEVER inserts a second copy!
      const deferredOnFramework = isFrameworkEditor(el) && activity.value === true;
      const claimed =
        activity.beforeInputPrevented ||
        activity.inputFired ||
        textChanged ||
        mutated ||
        deferredOnFramework;
      return { ok: false, atomic, pending: claimed, mutated: mutated || textChanged };
    } catch {
      return { ok: false, pending: false, mutated: false };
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
    if (text.length > 0) {
      el.classList?.remove?.('ql-blank');
    } else {
      el.classList?.add?.('ql-blank');
    }
    dispatchStandardInputEvents(el, text, 'insertReplacementText');
    return verifyReplacement(el, text);
  }

  /**
   * Completely replaces ALL text inside a textarea, input, or contenteditable editor.
   * Phase 1 tries ONLY non-destructive atomic strategies (preserving existing text and Ctrl+Z).
   * Phase 2 clears once via execCommand('delete') (no raw DOM wipe on Quill/ProseMirror) and retries.
   * Phase 3 (direct <p> DOM write) runs ONLY on plain non-framework contenteditable elements,
   * so Quill/ProseMirror can never report a false-positive ok before wiping content asynchronously.
   */
  function replaceElementText(el, newText, options = {}) {
    if (!el) return { ok: false, strategy: 'none', selected: false, error: 'No input element found.' };
    const text = typeof newText === 'string' ? newText.replace(/\r\n/g, '\n') : '';
    const selectAfter = options.selectAfter !== false;

    if (isTextInput(el)) {
      const res = replaceViaTextarea(el, text);
      const selected = res.ok && selectAfter ? selectAllText(el).ok : false;
      return { ok: res.ok, strategy: res.strategy, selected, atomic: Boolean(res.atomic) };
    }

    if (!isContentEditable(el)) {
      return { ok: false, strategy: 'unsupported', selected: false, error: 'Element is not editable.' };
    }

    const previousText = readElementText(el);
    const frameworkEditor = isFrameworkEditor(el);
    const preferredOrder = options.preferredOrder || ['execCommand', 'paste', 'dom'];
    const interactiveStrategies = preferredOrder.filter((s) => s === 'execCommand' || s === 'paste');

    focusEditorWithoutScroll(el);

    // Phase 1: Non-destructive atomic attempts (never deletes existing text before trying next strategy)
    for (const strategy of interactiveStrategies) {
      const before = readElementText(el);
      const res =
        strategy === 'paste'
          ? replaceViaPasteEvent(el, text, { atomic: true, beforeText: before })
          : replaceViaExecCommand(el, text, { atomic: true, beforeText: before });
      if (res.ok) {
        const selected = selectAfter ? selectAllText(el).ok : false;
        return { ok: true, strategy, selected, atomic: true };
      }
      // Critical double-insert guard: if this strategy claimed the event (preventDefault)
      // or already wrote candidate text into the editor, STOP immediately—do NOT fire a
      // second strategy on top of it!
      if (res.pending || res.mutated) {
        return { ok: false, strategy, selected: false, atomic: true, pending: true, mutated: Boolean(res.mutated) };
      }
    }

    // Phase 2: One controlled clear + retry (prevents appending on quirky editors without raw DOM wipe on Quill/ProseMirror)
    if (interactiveStrategies.length > 0 && (previousText.length > 0 || text.length > 0)) {
      const cleared = clearContentEditable(el, { allowDomWipe: !frameworkEditor });
      if (frameworkEditor && previousText.length > 0 && !cleared) {
        return {
          ok: false,
          strategy: 'clear-failed',
          selected: false,
          atomic: false,
          error: 'Could not safely clear the editor before replacing text.',
        };
      }
      for (const strategy of interactiveStrategies) {
        const before = readElementText(el);
        const res =
          strategy === 'paste'
            ? replaceViaPasteEvent(el, text, { atomic: false, beforeText: before })
            : replaceViaExecCommand(el, text, { atomic: false, beforeText: before });
        if (res.ok) {
          const selected = selectAfter ? selectAllText(el).ok : false;
          return { ok: true, strategy, selected, atomic: false };
        }
        if (res.pending || res.mutated) {
          return { ok: false, strategy, selected: false, atomic: false, pending: true, mutated: Boolean(res.mutated) };
        }
      }
    }

    // Phase 3: Direct DOM <p> fallback ONLY for non-framework plain contenteditable editors
    if (preferredOrder.includes('dom') && !frameworkEditor) {
      const res = replaceViaParagraphNodes(el, text);
      if (res.ok) {
        const selected = selectAfter ? selectAllText(el).ok : false;
        return { ok: true, strategy: 'dom', selected, atomic: false };
      }
    }

    // Safety net: if Phase 2 left the editor blank while replacing non-empty text, attempt to restore previousText
    if (normalizeForCompare(previousText).length > 0 && normalizeForCompare(readElementText(el)) === '') {
      for (const strategy of interactiveStrategies) {
        const rollback =
          strategy === 'paste'
            ? replaceViaPasteEvent(el, previousText, { atomic: false, beforeText: '' })
            : replaceViaExecCommand(el, previousText, { atomic: false, beforeText: '' });
        if (rollback.ok || rollback.pending || rollback.mutated) break;
      }
    }

    return { ok: false, strategy: 'exhausted', selected: false, atomic: false, error: 'Could not verify full text replacement inside editor.' };
  }

  /**
   * Async wrapper around replaceElementText that waits briefly when an editor claims
   * a paste event (preventDefault) or starts mutating asynchronously (e.g., Quill URL auto-linking),
   * without ever dispatching a duplicate second insert.
   */
  async function replaceElementTextAsync(el, newText, options = {}) {
    const res = replaceElementText(el, newText, options);
    if (res.ok || !res.pending) return res;

    const text = typeof newText === 'string' ? newText.replace(/\r\n/g, '\n') : '';
    const selectAfter = options.selectAfter !== false;
    const waitMs = options.settleTimeoutMs ?? 300;
    const deadline = Date.now() + waitMs;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 16));
      if (!el || (global.document && typeof global.document.contains === 'function' && !global.document.contains(el))) {
        return { ok: false, strategy: res.strategy, selected: false, atomic: Boolean(res.atomic) };
      }
      if (verifyReplacement(el, text).ok) {
        if (text.length > 0) el.classList?.remove?.('ql-blank');
        const selected = selectAfter ? selectAllText(el).ok : false;
        return { ok: true, strategy: res.strategy, selected, atomic: Boolean(res.atomic) };
      }
    }

    return { ok: false, strategy: res.strategy, selected: false, atomic: Boolean(res.atomic), error: 'Editor did not settle to expected text.' };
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
      replaceText(el, text, options = {}) {
        return replaceElementText(el, text, { ...options, preferredOrder: config.preferredOrder });
      },
      replaceTextAsync(el, text, options = {}) {
        return replaceElementTextAsync(el, text, { ...options, preferredOrder: config.preferredOrder });
      },
      tryUndo(el, expectedText) {
        return tryNativeUndo(el, expectedText);
      },
      selectAll(el = this.findInput()) {
        return selectAllText(el);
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
    isFrameworkEditor,
    hasEmbeddedAttachments,
    readElementText,
    readRecentContext,
    replaceElementText,
    replaceElementTextAsync,
    tryNativeUndo,
    selectAllText,
    clearContentEditable,
    verifyReplacement,
    normalizeForCompare,
    createAdapter,
  };
  global.__PromptRefineAdapters.list = global.__PromptRefineAdapters.list || [];
})(globalThis);
