/**
 * PromptRefine Content Script.
 * Runs in Chrome's isolated world — never accesses API keys or webpage JS globals.
 * UI is mounted inside a Shadow DOM using safe DOM APIs (no innerHTML) to stay immune to
 * host site CSS and Trusted Types policies.
 *
 * SAFETY GUARANTEE: Never auto-submits or clicks Send. Always preserves original draft on error.
 */
(function initPromptRefineContent(global) {
  if (global.__PromptRefineInitialized) return;
  global.__PromptRefineInitialized = true;

  const MESSAGE_TYPES = {
    REFINE_PROMPT: 'PROMPTREFINE_REFINE',
    TRIGGER_FROM_COMMAND: 'PROMPTREFINE_TRIGGER',
    GET_PUBLIC_SETTINGS: 'PROMPTREFINE_GET_PUBLIC_SETTINGS',
    OPEN_OPTIONS: 'PROMPTREFINE_OPEN_OPTIONS',
  };

  const MATCHED_HOSTS = ['gemini.google.com', 'chatgpt.com', 'chat.openai.com', 'claude.ai', 'grok.com'];

  const state = {
    adapter: null,
    activeEditor: null,
    showFloatingButton: true,
    includeThreadContext: true,
    shortcut: 'Alt+Shift+P',
    busy: false,
    isApplyingChange: false,
    lastResult: null, // { originalDraft, refinedDraft, category, reason, latencyMs, redactedCount, editor, inserted }
    lastUrl: global.location?.href || '',
    pendingSelectCancel: null,
    pendingSettleCancel: null,
    toastTimer: null,
    rafId: null,
  };

  const FALLBACK_CSS = `
    :host { all: initial; color-scheme: dark; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #f4f4f5; font-size: 13px; line-height: 1.4; }
    .pr-root { position: fixed; inset: 0; pointer-events: none; z-index: 2147483640; }
    .pr-interactive { pointer-events: auto; }
    .pr-panel-body { scrollbar-width: thin; scrollbar-color: rgba(113,113,122,0.55) transparent; }
    .pr-panel-body::-webkit-scrollbar { width: 6px; height: 6px; }
    .pr-panel-body::-webkit-scrollbar-track { background: transparent; }
    .pr-panel-body::-webkit-scrollbar-thumb { background: rgba(113,113,122,0.55); border-radius: 999px; }
    .pr-fab { position: fixed; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid rgba(99,102,241,0.45); background: rgba(24,24,27,0.92); color: #f4f4f5; font-size: 12px; font-weight: 500; cursor: pointer; }
    .pr-fab.pr-hidden { opacity: 0; pointer-events: none; }
    .pr-spinner { width: 12px; height: 12px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.3); border-top-color: #a5b4fc; animation: pr-spin 700ms linear infinite; }
    @keyframes pr-spin { to { transform: rotate(360deg); } }
    .pr-panel { position: fixed; display: flex; flex-direction: column; width: min(460px, calc(100vw - 24px)); max-height: min(440px, calc(100vh - 32px)); overflow: hidden; border-radius: 12px; border: 1px solid rgba(82,82,91,0.65); background: rgba(20,20,24,0.97); color: #f4f4f5; box-sizing: border-box; box-shadow: 0 14px 36px rgba(0,0,0,0.45); }
    .pr-panel.pr-compact { width: auto; max-width: min(520px, calc(100vw - 24px)); }
    .pr-panel-header { flex: 0 0 auto; padding: 9px 12px; background: rgba(24,24,28,0.98); border-bottom: 1px solid rgba(63,63,70,0.45); }
    .pr-panel.pr-compact .pr-panel-header { border-bottom: none; padding: 7px 10px; }
    .pr-panel-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 10px 12px 12px; }
    .pr-panel-footer { flex: 0 0 auto; display: flex; justify-content: flex-end; gap: 6px; padding: 8px 12px; border-top: 1px solid rgba(63,63,70,0.45); background: rgba(24,24,28,0.98); }
    .pr-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .pr-between { justify-content: space-between; }
    .pr-title { font-size: 12.5px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
    .pr-badge { font-size: 10.5px; font-weight: 600; padding: 2px 6px; border-radius: 999px; background: rgba(99,102,241,0.22); color: #c7d2fe; text-transform: uppercase; white-space: nowrap; }
    .pr-badge-success { background: rgba(16,185,129,0.2); color: #6ee7b7; }
    .pr-badge-warn { background: rgba(245,158,11,0.2); color: #fcd34d; }
    .pr-badge-error { background: rgba(239,68,68,0.22); color: #fca5a5; }
    .pr-muted { color: #a1a1aa; font-size: 11.5px; margin: 0; }
    .pr-text { color: #e4e4e7; font-size: 12.5px; margin: 0; word-break: break-word; }
    .pr-btn { display: inline-flex; align-items: center; height: 26px; padding: 0 9px; border-radius: 7px; border: 1px solid rgba(113,113,122,0.5); background: rgba(39,39,42,0.92); color: #f4f4f5; font-size: 11.5px; cursor: pointer; white-space: nowrap; }
    .pr-btn-primary { background: #4f46e5; border-color: #6366f1; color: #fff; }
    .pr-btn-warn { background: rgba(217,119,6,0.22); border-color: rgba(245,158,11,0.5); color: #fde68a; }
    .pr-close { border: none; background: transparent; color: #a1a1aa; font-size: 16px; width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; border-radius: 6px; }
    .pr-question-block { margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(63,63,70,0.5); }
    .pr-question-block:first-child { margin-top: 0; padding-top: 0; border-top: none; }
    .pr-question-label { font-size: 12px; font-weight: 500; margin-bottom: 6px; }
    .pr-chips { display: flex; flex-wrap: wrap; gap: 5px; }
    .pr-chip { padding: 4px 9px; border-radius: 999px; border: 1px solid rgba(113,113,122,0.5); background: rgba(39,39,42,0.85); color: #d4d4d8; font-size: 11.5px; cursor: pointer; }
    .pr-chip.pr-selected { background: #4f46e5; border-color: #818cf8; color: #fff; }
    .pr-input { width: 100%; box-sizing: border-box; margin-top: 6px; height: 28px; padding: 0 8px; border-radius: 6px; border: 1px solid rgba(113,113,122,0.5); background: #101014; color: #f4f4f5; font-size: 12px; }
    .pr-diff-grid { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
    .pr-diff-box { border-radius: 8px; border: 1px solid rgba(63,63,70,0.65); background: #101014; padding: 8px 10px; }
    .pr-diff-label { font-size: 10px; font-weight: 600; text-transform: uppercase; color: #a1a1aa; margin-bottom: 4px; }
    .pr-diff-pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 1.45; }
    .pr-toast { position: fixed; bottom: 20px; right: 20px; max-width: min(380px, calc(100vw - 32px)); display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: 10px; border: 1px solid rgba(63,63,70,0.65); background: rgba(20,20,24,0.97); color: #f4f4f5; font-size: 12.5px; box-shadow: 0 8px 24px rgba(0,0,0,0.35); word-break: break-word; }
    .pr-toast-error { border-color: rgba(239,68,68,0.65); }
    .pr-toast-success { border-color: rgba(16,185,129,0.6); }
    .pr-toast-info { border-color: rgba(99,102,241,0.6); }
  `;

  function el(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined && textContent !== null) node.textContent = textContent;
    return node;
  }

  function createBrandMarkIcon() {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');

    // Left raw prompt fragments
    const raw1 = document.createElementNS(svgNS, 'rect');
    raw1.setAttribute('x', '2.2'); raw1.setAttribute('y', '8.2');
    raw1.setAttribute('width', '5'); raw1.setAttribute('height', '2.2'); raw1.setAttribute('rx', '1.1');
    raw1.setAttribute('fill', '#94A3B8'); raw1.setAttribute('opacity', '0.78');

    const raw2 = document.createElementNS(svgNS, 'rect');
    raw2.setAttribute('x', '3.2'); raw2.setAttribute('y', '13.2');
    raw2.setAttribute('width', '3.6'); raw2.setAttribute('height', '2.2'); raw2.setAttribute('rx', '1.1');
    raw2.setAttribute('fill', '#94A3B8'); raw2.setAttribute('opacity', '0.58');

    // Distillation prism slash
    const slash = document.createElementNS(svgNS, 'path');
    slash.setAttribute('d', 'M8.8 19.2 L13.2 4.8');
    slash.setAttribute('stroke', '#67E8F9');
    slash.setAttribute('stroke-width', '2.4');
    slash.setAttribute('stroke-linecap', 'round');

    // Right refined output bars
    const ref1 = document.createElementNS(svgNS, 'rect');
    ref1.setAttribute('x', '14.8'); ref1.setAttribute('y', '5.8');
    ref1.setAttribute('width', '6.6'); ref1.setAttribute('height', '2.3'); ref1.setAttribute('rx', '1.15');
    ref1.setAttribute('fill', '#FFFFFF');

    const ref2 = document.createElementNS(svgNS, 'rect');
    ref2.setAttribute('x', '13.2'); ref2.setAttribute('y', '11');
    ref2.setAttribute('width', '8.2'); ref2.setAttribute('height', '2.3'); ref2.setAttribute('rx', '1.15');
    ref2.setAttribute('fill', '#A5B4FC');

    const ref3 = document.createElementNS(svgNS, 'rect');
    ref3.setAttribute('x', '11.6'); ref3.setAttribute('y', '16.2');
    ref3.setAttribute('width', '7.2'); ref3.setAttribute('height', '2.3'); ref3.setAttribute('rx', '1.15');
    ref3.setAttribute('fill', '#818CF8');

    svg.append(raw1, raw2, slash, ref1, ref2, ref3);
    return svg;
  }

  function selectAdapter() {
    const ns = global.__PromptRefineAdapters;
    if (!ns) return null;
    const host = global.location?.hostname || '';
    for (const candidate of ns.list || []) {
      if (candidate.matchesHost(host)) return candidate;
    }
    return ns.generic || null;
  }

  function isPreMatchedHost() {
    const host = global.location?.hostname || '';
    return MATCHED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  }

  // Mount closed Shadow DOM root so host-page JS cannot read drafts or click Send Unmasked
  const hostEl = document.createElement('div');
  hostEl.id = 'promptrefine-shadow-host';
  hostEl.setAttribute('aria-live', 'polite');
  const shadow = hostEl.attachShadow({ mode: 'closed' });

  const fallbackStyle = document.createElement('style');
  fallbackStyle.textContent = FALLBACK_CSS;
  shadow.appendChild(fallbackStyle);

  if (isPreMatchedHost()) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL('src/styles/floating-button.css');
    shadow.appendChild(link);
  }

  const root = el('div', 'pr-root');
  shadow.appendChild(root);

  const fab = el('button', 'pr-fab pr-interactive pr-hidden');
  fab.type = 'button';
  fab.title = 'Refine prompt (Alt+Shift+P)';
  fab.setAttribute('aria-label', 'Refine prompt (Alt+Shift+P)');
  const fabIcon = el('span', 'pr-fab-icon');
  fabIcon.appendChild(createBrandMarkIcon());
  const fabLabel = el('span', '', 'Refine');
  fab.append(fabIcon, fabLabel);
  // Prevent mousedown from blurring the chat editor before refinement reads/replaces it
  fab.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
  fab.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    runRefinement();
  });
  root.appendChild(fab);

  const panelSlot = el('div');
  // Prevent clicking floating panel action buttons (Restore Original, Copy, Deeper, etc.)
  // from blurring the chat editor; text <input> elements inside Quick Clarify remain focusable.
  panelSlot.addEventListener('mousedown', (e) => {
    const target = e.target;
    if (target && typeof target.closest === 'function' && target.closest('button')) {
      e.preventDefault();
    }
  });
  root.appendChild(panelSlot);

  const toastSlot = el('div');
  root.appendChild(toastSlot);

  document.documentElement.appendChild(hostEl);

  function clearPanel() {
    while (panelSlot.firstChild) panelSlot.removeChild(panelSlot.firstChild);
  }

  function showToast(message, variant = 'info', durationMs = 3800) {
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    while (toastSlot.firstChild) toastSlot.removeChild(toastSlot.firstChild);

    const toast = el('div', `pr-toast pr-interactive pr-toast-${variant}`);
    const body = el('span', '', message);
    const closeBtn = el('button', 'pr-close', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      while (toastSlot.firstChild) toastSlot.removeChild(toastSlot.firstChild);
    });
    toast.append(body, closeBtn);
    toastSlot.appendChild(toast);

    if (durationMs > 0) {
      state.toastTimer = setTimeout(() => {
        while (toastSlot.firstChild) toastSlot.removeChild(toastSlot.firstChild);
      }, durationMs);
    }
  }

  function setBusy(busy, editor = state.activeEditor) {
    state.busy = busy;
    fab.disabled = busy;
    while (fabIcon.firstChild) fabIcon.removeChild(fabIcon.firstChild);
    if (busy) {
      fabIcon.appendChild(el('span', 'pr-spinner'));
      fabLabel.textContent = 'Refining…';
      if (!panelSlot.hasChildNodes()) {
        const pill = el('div', 'pr-panel pr-interactive pr-compact');
        const header = el('div', 'pr-panel-header pr-row');
        header.append(el('span', 'pr-spinner'), el('span', 'pr-muted', 'Refining prompt…'));
        pill.dataset.busyPill = '1';
        pill.appendChild(header);
        panelSlot.appendChild(pill);
        positionElementAboveEditor(pill, state.adapter?.getAnchorRect(editor));
      }
    } else {
      fabIcon.appendChild(createBrandMarkIcon());
      fabLabel.textContent = 'Refine';
      const first = panelSlot.firstElementChild;
      if (first && first.dataset?.busyPill === '1') {
        clearPanel();
      }
    }
  }

  function positionElementAboveEditor(targetEl, rect, offsetBottom = 10) {
    const margin = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const estWidth = Math.min(460, vw - margin * 2);

    if (!rect || rect.width === 0) {
      targetEl.style.right = `${margin}px`;
      targetEl.style.bottom = '20px';
      targetEl.style.top = 'auto';
      targetEl.style.left = 'auto';
      targetEl.style.maxHeight = `${Math.max(160, Math.min(440, vh - 40))}px`;
      return;
    }

    // Clamp horizontally so panel never overflows left or right viewport edges
    const right = Math.max(margin, Math.min(vw - rect.right, vw - estWidth - margin));
    targetEl.style.right = `${right}px`;
    targetEl.style.left = 'auto';

    // Choose above vs below based on available viewport height so header NEVER clips off top
    const spaceAbove = rect.top - margin - offsetBottom;
    const spaceBelow = vh - rect.bottom - margin - offsetBottom;

    if (spaceAbove >= 180 || spaceAbove >= spaceBelow) {
      const bottom = Math.max(margin, vh - rect.top + offsetBottom);
      const maxH = Math.max(140, Math.min(440, vh - bottom - margin));
      targetEl.style.bottom = `${bottom}px`;
      targetEl.style.top = 'auto';
      targetEl.style.maxHeight = `${maxH}px`;
    } else if (spaceBelow >= 180) {
      const top = Math.max(margin, rect.bottom + offsetBottom);
      const maxH = Math.max(140, Math.min(440, vh - top - margin));
      targetEl.style.top = `${top}px`;
      targetEl.style.bottom = 'auto';
      targetEl.style.maxHeight = `${maxH}px`;
    } else {
      // Fallback for very short viewports: anchor cleanly at bottom-right inside screen bounds
      targetEl.style.bottom = `${margin}px`;
      targetEl.style.top = 'auto';
      targetEl.style.maxHeight = `${Math.max(140, vh - margin * 2)}px`;
    }
  }

  function updateFabPosition() {
    if (!state.adapter) state.adapter = selectAdapter();
    if (!state.adapter) return;

    const editor = state.adapter.findInput();
    if (editor !== state.activeEditor) {
      state.activeEditor = editor;
      if (editor) attachEditTracker(editor);
    }

    const shouldShow =
      state.showFloatingButton &&
      isPreMatchedHost() &&
      Boolean(editor) &&
      !panelSlot.hasChildNodes();

    if (!shouldShow && !state.busy) {
      fab.classList.add('pr-hidden');
      return;
    }

    const rect = state.adapter.getAnchorRect(editor);
    if (!rect || rect.width < 120 || rect.bottom < 0 || rect.top > window.innerHeight) {
      fab.classList.add('pr-hidden');
      return;
    }

    const fabWidth = 84;
    const right = Math.max(12, window.innerWidth - rect.right + 4);
    const top = Math.max(8, Math.min(rect.top - 36, window.innerHeight - 40));
    if (right + fabWidth > window.innerWidth) {
      fab.style.right = '16px';
    } else {
      fab.style.right = `${right}px`;
    }
    fab.style.top = `${top}px`;
    fab.style.bottom = 'auto';
    fab.style.left = 'auto';
    fab.classList.remove('pr-hidden');
  }

  function clearUndoState({ dismissPanel = false } = {}) {
    cancelScheduledSelectAll();
    cancelScheduledSettleGuard();
    state.lastResult = null;
    if (dismissPanel && panelSlot.hasChildNodes() && !panelSlot.firstElementChild?.dataset?.busyPill) {
      clearPanel();
      scheduleReposition();
    }
  }

  function cancelScheduledSettleGuard() {
    if (typeof state.pendingSettleCancel === 'function') {
      state.pendingSettleCancel();
      state.pendingSettleCancel = null;
    }
  }

  function cancelScheduledSelectAll() {
    if (typeof state.pendingSelectCancel === 'function') {
      state.pendingSelectCancel();
      state.pendingSelectCancel = null;
    }
  }

  /**
   * Ensures the newly inserted/restored prompt stays natively selected even if a rich editor
   * (e.g., Gemini Quill / ProseMirror) settles its selection model one frame later.
   * Immediately cancels if the user presses a key, clicks, or starts composing.
   */
  function applyAndConfirmSelectAll(editor) {
    cancelScheduledSelectAll();
    if (!editor || !state.adapter?.selectAll || !document.contains(editor)) return;

    state.adapter.selectAll(editor);

    let cancelled = false;
    let rafId = null;
    const cancel = () => {
      cancelled = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      editor.removeEventListener('keydown', cancel);
      editor.removeEventListener('pointerdown', cancel);
      editor.removeEventListener('compositionstart', cancel);
    };

    editor.addEventListener('keydown', cancel, { once: true });
    editor.addEventListener('pointerdown', cancel, { once: true });
    editor.addEventListener('compositionstart', cancel, { once: true });

    rafId = requestAnimationFrame(() => {
      if (!cancelled && document.contains(editor) && document.activeElement === editor) {
        state.adapter.selectAll(editor);
      }
      cancel();
      if (state.pendingSelectCancel === cancel) state.pendingSelectCancel = null;
    });

    state.pendingSelectCancel = cancel;
  }

  function normalizeCompare(str) {
    const fn = global.__PromptRefineAdapters?.base?.normalizeForCompare;
    if (typeof fn === 'function') return fn(str);
    return (str || '').replace(/\u200B/g, '').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  }

  function scheduleReposition() {
    if (state.rafId !== null) return;
    state.rafId = requestAnimationFrame(() => {
      state.rafId = null;
      // Clear stale undo state immediately on SPA navigation (e.g., new conversation)
      const currentUrl = global.location?.href || '';
      if (currentUrl && currentUrl !== state.lastUrl) {
        state.lastUrl = currentUrl;
        clearUndoState({ dismissPanel: true });
      }
      updateFabPosition();
      const openPanel = panelSlot.firstElementChild;
      if (openPanel && state.activeEditor) {
        positionElementAboveEditor(openPanel, state.adapter?.getAnchorRect(state.activeEditor));
      }
    });
  }

  function attachEditTracker(editor) {
    if (editor.dataset?.promptrefineTracked) return;
    try {
      editor.dataset.promptrefineTracked = '1';
    } catch {
      // ignore read-only dataset
    }
    editor.addEventListener('input', () => {
      if (state.isApplyingChange) return;
      if (!state.lastResult || state.lastResult.editor !== editor) return;
      if (!state.lastResult.inserted) return;
      const current = state.adapter.readText(editor);
      // Meaningful edit invalidates the temporary Restore Original state cleanly (no stale Undo!)
      if (normalizeCompare(current) !== normalizeCompare(state.lastResult.refinedDraft)) {
        clearUndoState({ dismissPanel: true });
      }
    });
  }

  async function copyToClipboard(text, label = 'refined prompt') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`Copied ${label} to clipboard.`, 'success', 2400);
      return true;
    } catch {
      // Legacy fallback
      try {
        const temp = document.createElement('textarea');
        temp.value = text;
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(temp);
        if (ok) {
          showToast(`Copied ${label} to clipboard.`, 'success', 2400);
          return true;
        }
      } catch {
        // ignore
      }
      showToast('Could not copy automatically. Select the text and press Ctrl+C.', 'error', 3600);
      return false;
    }
  }

  function renderSecretWarningPanel(secretTypes, secretBypassToken, draft, fullOriginal, selectionInfo, threadContext, editor, clarificationAnswers, verbosityOverride) {
    clearPanel();
    const panel = el('div', 'pr-panel pr-interactive');
    const header = el('div', 'pr-panel-header pr-row pr-between');
    const title = el('div', 'pr-title');
    title.append(el('span', 'pr-badge pr-badge-warn', 'Secret Guard'), el('span', '', 'Possible secret detected'));
    const closeBtn = el('button', 'pr-close', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      clearPanel();
      scheduleReposition();
    });
    header.append(title, closeBtn);

    const body = el('div', 'pr-panel-body');
    const desc = el(
      'p',
      'pr-text',
      `Detected: ${secretTypes.join(', ')}. Mask locally before sending to the AI provider (it will be restored in your draft afterwards).`
    );
    body.appendChild(desc);

    const actions = el('div', 'pr-panel-footer');
    const cancelBtn = el('button', 'pr-btn', 'Cancel');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => {
      clearPanel();
      scheduleReposition();
    });

    const maskBtn = el('button', 'pr-btn pr-btn-primary', 'Mask & Refine');
    maskBtn.type = 'button';
    maskBtn.addEventListener('click', () => {
      clearPanel();
      sendRefineRequest({ draft, fullOriginal, selectionInfo, threadContext, editor, clarificationAnswers, verbosityOverride, maskSecrets: true });
    });

    const sendAnywayBtn = el('button', 'pr-btn pr-btn-warn', 'Send Unmasked');
    sendAnywayBtn.type = 'button';
    sendAnywayBtn.addEventListener('click', () => {
      clearPanel();
      sendRefineRequest({
        draft,
        fullOriginal,
        selectionInfo,
        threadContext,
        editor,
        clarificationAnswers,
        verbosityOverride,
        allowUnmaskedSecrets: true,
        secretBypassToken,
      });
    });

    actions.append(cancelBtn, sendAnywayBtn, maskBtn);
    panel.append(header, body, actions);
    panelSlot.appendChild(panel);
    positionElementAboveEditor(panel, state.adapter?.getAnchorRect(editor));
    scheduleReposition();
  }

  function renderClarificationPanel(result, draft, fullOriginal, selectionInfo, threadContext, editor, verbosityOverride) {
    clearPanel();
    const panel = el('div', 'pr-panel pr-interactive');
    const header = el('div', 'pr-panel-header pr-row pr-between');
    const title = el('div', 'pr-title');
    title.append(el('span', 'pr-badge', 'Quick Clarify'), el('span', '', 'Missing context'));
    const closeBtn = el('button', 'pr-close', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      clearPanel();
      scheduleReposition();
    });
    header.append(title, closeBtn);
    panel.appendChild(header);

    const body = el('div', 'pr-panel-body');
    if (result.reason) {
      const reasonEl = el('p', 'pr-muted', result.reason);
      reasonEl.style.marginBottom = '8px';
      body.appendChild(reasonEl);
    }

    const selections = result.clarifyingQuestions.map((q) => ({
      question: q.question,
      selected: '',
      custom: '',
    }));

    result.clarifyingQuestions.forEach((q, idx) => {
      const block = el('div', 'pr-question-block');
      block.appendChild(el('div', 'pr-question-label', q.question));

      const chips = el('div', 'pr-chips');
      const chipButtons = [];
      (q.options || []).forEach((opt) => {
        const chip = el('button', 'pr-chip', opt);
        chip.type = 'button';
        chip.addEventListener('click', () => {
          const already = chip.classList.contains('pr-selected');
          chipButtons.forEach((b) => b.classList.remove('pr-selected'));
          if (already) {
            selections[idx].selected = '';
          } else {
            chip.classList.add('pr-selected');
            selections[idx].selected = opt;
          }
        });
        chipButtons.push(chip);
        chips.appendChild(chip);
      });
      block.appendChild(chips);

      const input = el('input', 'pr-input');
      input.type = 'text';
      input.placeholder = 'Or type your own short answer…';
      input.addEventListener('input', () => {
        selections[idx].custom = input.value.trim();
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitClarification();
        }
      });
      block.appendChild(input);

      body.appendChild(block);
    });
    panel.appendChild(body);

    const actions = el('div', 'pr-panel-footer');
    const skipBtn = el('button', 'pr-btn', 'Skip & refine anyway');
    skipBtn.type = 'button';
    skipBtn.addEventListener('click', () => {
      clearPanel();
      sendRefineRequest({
        draft,
        fullOriginal,
        selectionInfo,
        threadContext,
        editor,
        verbosityOverride,
        clarificationAnswers: [{ question: 'Clarification skipped', answer: 'Refine using only what is provided without inventing assumptions.' }],
      });
    });

    function submitClarification() {
      const answers = selections
        .map((s) => ({
          question: s.question,
          answer: s.custom || s.selected,
        }))
        .filter((a) => a.answer);

      clearPanel();
      sendRefineRequest({
        draft,
        fullOriginal,
        selectionInfo,
        threadContext,
        editor,
        verbosityOverride,
        clarificationAnswers:
          answers.length > 0
            ? answers
            : [{ question: 'Clarification skipped', answer: 'Refine using only what is provided without inventing assumptions.' }],
      });
    }

    const applyBtn = el('button', 'pr-btn pr-btn-primary', 'Refine with answers');
    applyBtn.type = 'button';
    applyBtn.addEventListener('click', submitClarification);

    actions.append(skipBtn, applyBtn);
    panel.appendChild(actions);
    panelSlot.appendChild(panel);
    positionElementAboveEditor(panel, state.adapter?.getAnchorRect(editor));
    scheduleReposition();
  }

  function scheduleSettleGuard(editor, expectedText, onLost) {
    cancelScheduledSettleGuard();
    if (!editor || !document.contains(editor)) return;
    let cancelled = false;
    let timerId = null;
    const cleanup = () => {
      cancelled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      editor.removeEventListener('keydown', cancel);
      editor.removeEventListener('pointerdown', cancel);
      editor.removeEventListener('compositionstart', cancel);
    };
    const cancel = () => {
      cleanup();
      if (state.pendingSettleCancel === cancel) state.pendingSettleCancel = null;
    };
    editor.addEventListener('keydown', cancel, { once: true });
    editor.addEventListener('pointerdown', cancel, { once: true });
    editor.addEventListener('compositionstart', cancel, { once: true });

    timerId = setTimeout(() => {
      const wasCancelled = cancelled;
      cancel();
      if (wasCancelled || !document.contains(editor)) return;
      const current = state.adapter.readText(editor);
      if (normalizeCompare(current) !== normalizeCompare(expectedText)) {
        onLost(current);
      }
    }, 120);

    state.pendingSettleCancel = cancel;
  }

  function renderRecoveryPanel(originalDraft, refinedDraft, editor, message) {
    clearPanel();
    const panel = el('div', 'pr-panel pr-interactive');
    const header = el('div', 'pr-panel-header pr-row pr-between');
    const title = el('div', 'pr-title');
    title.append(el('span', 'pr-badge pr-badge-warn', 'Drafts Saved'), el('span', '', 'Manual copy ready'));
    const closeBtn = el('button', 'pr-close', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      clearPanel();
      scheduleReposition();
    });
    header.append(title, closeBtn);

    const body = el('div', 'pr-panel-body');
    body.appendChild(el('p', 'pr-text', message));
    const grid = el('div', 'pr-diff-grid');
    const origBox = el('div', 'pr-diff-box');
    origBox.appendChild(el('div', 'pr-diff-label', 'Original prompt'));
    origBox.appendChild(el('pre', 'pr-diff-pre', originalDraft));
    const refBox = el('div', 'pr-diff-box');
    refBox.appendChild(el('div', 'pr-diff-label', 'Refined prompt'));
    refBox.appendChild(el('pre', 'pr-diff-pre', refinedDraft));
    grid.append(origBox, refBox);
    body.appendChild(grid);

    const actions = el('div', 'pr-panel-footer');
    const copyRefBtn = el('button', 'pr-btn', 'Copy Refined');
    copyRefBtn.type = 'button';
    copyRefBtn.addEventListener('click', () => copyToClipboard(refinedDraft));
    const copyOrigBtn = el('button', 'pr-btn pr-btn-primary', 'Copy Original');
    copyOrigBtn.type = 'button';
    copyOrigBtn.addEventListener('click', () => copyToClipboard(originalDraft, 'original prompt'));
    actions.append(copyRefBtn, copyOrigBtn);

    panel.append(header, body, actions);
    panelSlot.appendChild(panel);
    positionElementAboveEditor(panel, state.adapter?.getAnchorRect(editor));
    scheduleReposition();
  }

  function renderPostRefineBar(record, inserted) {
    clearPanel();
    const panel = el('div', `pr-panel pr-interactive${inserted ? ' pr-compact' : ''}`);

    const header = el('div', 'pr-panel-header pr-row pr-between');
    const left = el('div', 'pr-row');
    left.appendChild(
      el('span', `pr-badge ${inserted ? 'pr-badge-success' : 'pr-badge-warn'}`, inserted ? 'Refined' : 'Preview Only')
    );
    const metaText = `${record.category.replace(/_/g, ' ')}${record.latencyMs ? ` · ${(record.latencyMs / 1000).toFixed(1)}s` : ''}`;
    left.appendChild(el('span', 'pr-muted', metaText));
    if (record.redactedCount > 0) {
      left.appendChild(el('span', 'pr-muted', `· ${record.redactedCount} secret(s) masked`));
    }

    const controls = el('div', 'pr-row');

    if (inserted) {
      const undoBtn = el('button', 'pr-btn', 'Restore Original');
      undoBtn.type = 'button';
      undoBtn.setAttribute('aria-label', 'Restore original prompt');
      undoBtn.title = 'Restore your exact original prompt (Ctrl+Z may also work in this editor)';
      undoBtn.addEventListener('click', async () => {
        if (state.isApplyingChange) return;
        if (!state.lastResult || state.lastResult !== record) {
          clearPanel();
          return;
        }
        const originalToRestore = record.originalDraft;
        const refinedBackup = record.refinedDraft;
        const targetEditor = document.contains(record.editor) ? record.editor : null;
        if (!targetEditor) {
          clearUndoState({ dismissPanel: false });
          copyToClipboard(originalToRestore, 'original prompt');
          renderRecoveryPanel(
            originalToRestore,
            refinedBackup,
            record.editor,
            'Original chat editor is no longer active. Both prompts are preserved below.'
          );
          return;
        }

        state.isApplyingChange = true;
        let restoreRes = { ok: false };
        try {
          // Only use native execCommand('undo') on plain non-framework inputs where the edit
          // did NOT go through synthetic paste. On Quill / ProseMirror / Tiptap (Gemini,
          // ChatGPT, Claude, Grok), execCommand('undo') bypasses or desyncs the editor's
          // internal Delta/selection stack and can truncate text mid-word before fallback
          // paste runs in the same tick.
          const isFramework = Boolean(global.__PromptRefineAdapters?.base?.isFrameworkEditor?.(targetEditor));
          if (
            record.atomic &&
            !isFramework &&
            record.insertStrategy !== 'paste' &&
            typeof state.adapter.tryUndo === 'function'
          ) {
            const undoRes = state.adapter.tryUndo(targetEditor, originalToRestore);
            if (undoRes.ok) {
              restoreRes = undoRes;
            }
          }
          if (!restoreRes.ok) {
            restoreRes =
              typeof state.adapter.replaceTextAsync === 'function'
                ? await state.adapter.replaceTextAsync(targetEditor, originalToRestore, { selectAfter: true })
                : state.adapter.replaceText(targetEditor, originalToRestore, { selectAfter: true });
          }
        } finally {
          setTimeout(() => {
            state.isApplyingChange = false;
          }, 0);
        }

        if (restoreRes.ok) {
          clearUndoState({ dismissPanel: true });
          applyAndConfirmSelectAll(targetEditor);
          showToast('Original prompt restored and selected.', 'info', 2400);
          // Catch async framework resets (e.g., Quill MutationObserver clearing the composer)
          scheduleSettleGuard(targetEditor, originalToRestore, () => {
            renderRecoveryPanel(
              originalToRestore,
              refinedBackup,
              targetEditor,
              'The editor cleared the text right after restore. Both your original and refined prompts are saved below.'
            );
          });
        } else {
          clearUndoState({ dismissPanel: false });
          copyToClipboard(originalToRestore, 'original prompt');
          renderRecoveryPanel(
            originalToRestore,
            refinedBackup,
            targetEditor,
            'Could not auto-restore into this editor. Both your original and refined prompts are saved below.'
          );
        }
      });
      controls.appendChild(undoBtn);
    }

    const copyBtn = el('button', 'pr-btn', 'Copy');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => copyToClipboard(record.refinedDraft));
    controls.appendChild(copyBtn);

    if (!record.isBlueprint) {
      const deeperBtn = el('button', 'pr-btn pr-btn-primary', 'Deeper');
      deeperBtn.type = 'button';
      deeperBtn.title = 'Upgrade original draft to Engineering mode blueprint';
      deeperBtn.addEventListener('click', () => {
        if (state.busy) return;
        const targetEditor = document.contains(record.editor) ? record.editor : state.adapter.findInput();
        const canReplaceDirectly =
          inserted &&
          targetEditor &&
          normalizeCompare(state.adapter.readText(targetEditor)) === normalizeCompare(record.refinedDraft);
        let restoredOriginal = false;
        if (canReplaceDirectly) {
          state.isApplyingChange = true;
          try {
            restoredOriginal = Boolean(
              state.adapter.replaceText(targetEditor, record.originalDraft, { selectAfter: false })?.ok
            );
          } finally {
            setTimeout(() => {
              state.isApplyingChange = false;
            }, 0);
          }
        }
        const savedOriginal = record.originalDraft;
        const savedContext = record.threadContext || '';
        clearUndoState({ dismissPanel: true });
        sendRefineRequest({
          draft: savedOriginal,
          fullOriginal: savedOriginal,
          selectionInfo: null,
          threadContext: savedContext,
          editor: targetEditor || record.editor,
          verbosityOverride: 'engineering',
          previewOnly: (!canReplaceDirectly || !restoredOriginal) && inserted,
        });
      });
      controls.appendChild(deeperBtn);
    }

    const diffBtn = el('button', 'pr-btn', 'Diff');
    diffBtn.type = 'button';
    const diffContainer = el('div', 'pr-panel-body');
    let diffOpen = !inserted;
    diffBtn.addEventListener('click', () => {
      diffOpen = !diffOpen;
      panel.classList.toggle('pr-compact', !diffOpen);
      diffBtn.textContent = diffOpen ? 'Hide' : 'Diff';
      renderDiff();
      positionElementAboveEditor(panel, state.adapter?.getAnchorRect(record.editor));
    });
    controls.appendChild(diffBtn);

    const closeBtn = el('button', 'pr-close', '×');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => {
      clearPanel();
      scheduleReposition();
    });
    controls.appendChild(closeBtn);

    header.append(left, controls);
    panel.appendChild(header);

    function renderDiff() {
      while (diffContainer.firstChild) diffContainer.removeChild(diffContainer.firstChild);
      if (!diffOpen) {
        diffContainer.style.display = 'none';
        return;
      }
      diffContainer.style.display = 'block';

      if (!inserted) {
        diffContainer.appendChild(
          el(
            'p',
            'pr-muted',
            'Kept your original draft untouched (attachments detected or editor rejected auto-replace). Copy the refined prompt below.'
          )
        );
      }

      if (record.qualityWarnings && record.qualityWarnings.length > 0) {
        const warnLine = el(
          'p',
          'pr-muted',
          `Quality check (${record.qualityScore}/100): ${record.qualityWarnings.map((w) => w.replace(/_/g, ' ')).join(', ')}`
        );
        warnLine.style.marginTop = '6px';
        diffContainer.appendChild(warnLine);
      }

      const grid = el('div', 'pr-diff-grid');

      const origBox = el('div', 'pr-diff-box');
      origBox.appendChild(el('div', 'pr-diff-label', 'Original'));
      origBox.appendChild(el('pre', 'pr-diff-pre', record.originalDraft));

      const refBox = el('div', 'pr-diff-box');
      refBox.appendChild(el('div', 'pr-diff-label', 'Refined'));
      refBox.appendChild(el('pre', 'pr-diff-pre', record.refinedDraft));

      grid.append(origBox, refBox);
      diffContainer.appendChild(grid);
    }

    if (diffOpen) {
      diffBtn.textContent = 'Hide';
    }
    renderDiff();
    panel.appendChild(diffContainer);

    panelSlot.appendChild(panel);
    positionElementAboveEditor(panel, state.adapter?.getAnchorRect(record.editor));
    scheduleReposition();
  }

  async function sendRefineRequest({
    draft,
    fullOriginal = draft,
    selectionInfo = null,
    threadContext = '',
    editor,
    clarificationAnswers = null,
    verbosityOverride = null,
    previewOnly = false,
    maskSecrets = false,
    allowUnmaskedSecrets = false,
    secretBypassToken = '',
  }) {
    if (state.busy) return;
    setBusy(true, editor);

    try {
      const response = await chrome.runtime.sendMessage({
        type: MESSAGE_TYPES.REFINE_PROMPT,
        draft,
        platformName: state.adapter?.name || 'AI assistant',
        threadContext,
        clarificationAnswers,
        verbosityOverride,
        maskSecrets,
        allowUnmaskedSecrets,
        secretBypassToken,
      });

      if (!response || !response.ok) {
        const errCode = response?.error?.code;
        let msg = response?.error?.message || 'Refinement failed. Your original draft is safe.';
        if (errCode === 'TOO_LONG' && state.adapter?.describe) {
          msg = `${msg} [Matched: <${state.adapter.describe(editor)}>]`;
        }
        showToast(msg, 'error', 6000);
        return;
      }

      const result = response.result;

      if (result.action === 'secret_warning') {
        renderSecretWarningPanel(
          result.secretTypes,
          result.secretBypassToken || '',
          draft,
          fullOriginal,
          selectionInfo,
          threadContext,
          editor,
          clarificationAnswers,
          verbosityOverride
        );
        return;
      }

      if (result.action === 'no_op') {
        showToast(result.reason || 'Your draft is already crisp and clear.', 'info', 3600);
        return;
      }

      if (result.action === 'clarify') {
        renderClarificationPanel(result, draft, fullOriginal, selectionInfo, threadContext, editor, verbosityOverride);
        return;
      }

      if (result.action === 'refine' && result.refinedPrompt) {
        const editorConnected = Boolean(editor && document.contains(editor));
        const hasAttachments = editorConnected ? state.adapter.hasAttachments(editor) : false;
        const activeEl = document.activeElement;
        const base = global.__PromptRefineAdapters?.base;
        const focusMovedToOtherInput = Boolean(
          activeEl &&
          activeEl !== editor &&
          activeEl !== document.body &&
          activeEl !== document.documentElement &&
          activeEl !== hostEl &&
          base &&
          (base.isTextInput(activeEl) || base.isContentEditable(activeEl))
        );

        let inserted = false;
        let insertAtomic = false;
        let insertStrategy = '';

        if (!editorConnected) {
          showToast('Target chat editor changed during refinement. Showing preview so your text stays safe.', 'info', 4500);
        } else if (focusMovedToOtherInput) {
          showToast('Focus moved to another input while refining. Showing preview instead of switching focus.', 'info', 4500);
        } else if (!hasAttachments && !previewOnly) {
          // Verify editor still holds the exact original draft before replacing
          const currentDraft = state.adapter.readText(editor);
          if (normalizeCompare(currentDraft) === normalizeCompare(fullOriginal)) {
            state.isApplyingChange = true;
            let replaceRes;
            try {
              // Always replace the ENTIRE prompt and select all newly inserted text
              replaceRes =
                typeof state.adapter.replaceTextAsync === 'function'
                  ? await state.adapter.replaceTextAsync(editor, result.refinedPrompt, { selectAfter: true })
                  : state.adapter.replaceText(editor, result.refinedPrompt, { selectAfter: true });
            } finally {
              setTimeout(() => {
                state.isApplyingChange = false;
              }, 0);
            }
            inserted = Boolean(replaceRes.ok);
            insertAtomic = Boolean(replaceRes.atomic);
            insertStrategy = replaceRes.strategy || '';
            if (inserted) {
              applyAndConfirmSelectAll(editor);
              scheduleSettleGuard(editor, result.refinedPrompt, () => {
                state.lastResult = null;
                renderRecoveryPanel(
                  fullOriginal,
                  result.refinedPrompt,
                  editor,
                  'The editor cleared the text right after refinement. Both your original and refined prompts are saved below.'
                );
              });
            }
          } else {
            showToast('Draft changed while refining. Showing refined preview instead of overwriting.', 'info', 4500);
          }
        }

        const record = {
          originalDraft: fullOriginal,
          refinedDraft: result.refinedPrompt,
          category: result.category || 'general',
          reason: result.reason || '',
          latencyMs: result.latencyMs || 0,
          redactedCount: result.redactedCount || 0,
          threadContext,
          isBlueprint: verbosityOverride === 'engineering' || verbosityOverride === 'blueprint' || result.isBlueprint === true,
          qualityScore: typeof result.qualityScore === 'number' ? result.qualityScore : 100,
          qualityWarnings: Array.isArray(result.qualityWarnings) ? result.qualityWarnings : [],
          editor,
          inserted,
          atomic: insertAtomic,
          insertStrategy,
        };
        state.lastResult = inserted ? record : null;
        renderPostRefineBar(record, inserted);
      }
    } catch {
      showToast('Extension communication error. Reload the page if you just updated PromptRefine.', 'error', 5000);
    } finally {
      setBusy(false);
      scheduleReposition();
    }
  }

  function runRefinement() {
    if (state.busy) return;
    if (!state.adapter) state.adapter = selectAdapter();
    if (!state.adapter) {
      showToast('Unsupported page. Click inside a text field on Gemini, ChatGPT, or Claude.', 'error', 4000);
      return;
    }

    const editor = state.adapter.findInput();
    if (!editor) {
      showToast('Could not locate a prompt input field on this page.', 'error', 4000);
      return;
    }

    state.activeEditor = editor;
    attachEditTracker(editor);

    // Always capture the COMPLETE original prompt exactly (preserving line breaks & internal whitespace)
    const fullText = state.adapter.readText(editor);
    if (!fullText.trim()) {
      const hint = state.shortcut ? `pressing ${state.shortcut}` : 'refining';
      showToast(`Type a prompt draft first before ${hint}.`, 'info', 3000);
      return;
    }

    // Starting a new refinement invalidates any prior Undo state cleanly
    clearUndoState({ dismissPanel: false });

    const threadContext =
      state.includeThreadContext && state.adapter.getRecentContext
        ? state.adapter.getRecentContext({ maxTurns: 4, maxChars: 2800 })
        : '';

    clearPanel();
    sendRefineRequest({
      draft: fullText,
      fullOriginal: fullText,
      selectionInfo: null,
      threadContext,
      editor,
    });
  }

  // Listen to background command & context menu triggers
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender?.id !== chrome.runtime.id) return false;
    if (message?.type === MESSAGE_TYPES.TRIGGER_FROM_COMMAND) {
      runRefinement();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  // Load initial public UI settings (no API keys ever requested)
  chrome.runtime
    .sendMessage({ type: MESSAGE_TYPES.GET_PUBLIC_SETTINGS })
    .then((res) => {
      if (res?.ok && res.settings) {
        state.showFloatingButton = res.settings.showFloatingButton !== false;
        state.includeThreadContext = res.settings.includeThreadContext !== false;
        if (typeof res.settings.shortcut === 'string') {
          state.shortcut = res.settings.shortcut;
          const label = state.shortcut ? `Refine prompt (${state.shortcut})` : 'Refine prompt';
          fab.title = label;
          fab.setAttribute('aria-label', label);
        }
        scheduleReposition();
      }
    })
    .catch(() => {});

  // React to settings changes without page refresh
  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.promptrefine_settings) return;
      const next = changes.promptrefine_settings.newValue;
      if (next && typeof next.showFloatingButton === 'boolean') {
        state.showFloatingButton = next.showFloatingButton;
        scheduleReposition();
      }
      if (next && typeof next.includeThreadContext === 'boolean') {
        state.includeThreadContext = next.includeThreadContext;
      }
    });
  }

  // Track SPA layout changes and editor repositioning cleanly
  state.adapter = selectAdapter();
  const observer = new MutationObserver(() => scheduleReposition());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panelSlot.hasChildNodes()) {
      clearPanel();
      scheduleReposition();
    }
  });
  window.addEventListener('resize', scheduleReposition, { passive: true });
  window.addEventListener('scroll', scheduleReposition, { passive: true, capture: true });
  document.addEventListener('focusin', scheduleReposition, { passive: true });

  scheduleReposition();
})(globalThis);
