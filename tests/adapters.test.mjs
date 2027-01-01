import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ADAPTERS_DIR = path.resolve(import.meta.dirname, '..', 'src', 'content', 'adapters');

function createClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach((n) => set.add(n)),
    remove: (...names) => names.forEach((n) => set.delete(n)),
    contains: (name) => set.has(name),
    toggle: (name, force) => {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return force;
    },
  };
}

function createMockElement(tagName, attrs = {}) {
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    type: attrs.type || '',
    value: attrs.value || '',
    selectionStart: attrs.selectionStart ?? 0,
    selectionEnd: attrs.selectionEnd ?? 0,
    isContentEditable: attrs.contenteditable === 'true',
    classList: createClassList(attrs.classes || []),
    dataset: {},
    style: {},
    childNodes: children,
    get firstChild() {
      return children[0] || null;
    },
    get textContent() {
      if (children.length > 0) {
        return children.map((c) => c.textContent || c.nodeValue || '').join('');
      }
      return this._text || '';
    },
    set textContent(v) {
      children.length = 0;
      this._text = String(v);
    },
    _text: attrs.text || '',
    getAttribute: (k) => attrs[k] ?? null,
    contains(target) {
      if (target === this) return true;
      for (const c of children) {
        if (c === target || (typeof c.contains === 'function' && c.contains(target))) return true;
      }
      return false;
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    removeChild(child) {
      const i = children.indexOf(child);
      if (i !== -1) children.splice(i, 1);
    },
    querySelector: (sel) => (attrs._attachments && sel.includes('img') ? {} : null),
    getBoundingClientRect: () => attrs.rect || { width: 400, height: 60, top: 500, bottom: 560, left: 100, right: 500 },
    focus() {
      this._focused = true;
      if (this.ownerDocument) this.ownerDocument.activeElement = this;
    },
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    select() {
      this.selectionStart = 0;
      this.selectionEnd = String(this.value || '').length;
    },
    addEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    dispatchEvent(event) {
      const arr = listeners.get(event.type) || [];
      for (const fn of arr) fn(event);
      return true;
    },
    getEventsFired() {
      return Array.from(listeners.keys());
    },
    ownerDocument: null,
  };
  return el;
}

function loadAdapters(hostname, selectorMap = {}, activeElement = null, options = {}) {
  let currentRanges = [];
  const docEvents = [];
  const selection = {
    get rangeCount() {
      return currentRanges.length;
    },
    getRangeAt(idx) {
      return currentRanges[idx];
    },
    removeAllRanges() {
      currentRanges = [];
    },
    addRange(r) {
      currentRanges = [r];
    },
  };

  const doc = {
    activeElement,
    createElement: (tag) => {
      const node = createMockElement(tag);
      node.ownerDocument = doc;
      return node;
    },
    createTextNode: (text) => ({ nodeType: 3, nodeValue: text, textContent: text }),
    createRange: () => ({
      commonAncestorContainer: null,
      selectNodeContents(target) {
        this.commonAncestorContainer = target;
      },
      collapse() {},
    }),
    querySelectorAll: (sel) => selectorMap[sel] || [],
    dispatchEvent: (ev) => {
      docEvents.push(ev.type);
      return true;
    },
    execCommand: options.execCommand,
    defaultView: null,
  };

  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.defaultPrevented = false;
      Object.assign(this, init);
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
  }
  class MockInputEvent extends MockEvent {}
  class MockDataTransfer {
    constructor() {
      this._data = new Map();
    }
    setData(k, v) {
      this._data.set(k, v);
    }
    getData(k) {
      return this._data.get(k) || '';
    }
  }
  class MockClipboardEvent extends MockEvent {}

  const sandbox = {
    location: { hostname },
    document: doc,
    window: { getSelection: () => selection },
    setTimeout,
    Event: MockEvent,
    InputEvent: MockInputEvent,
    DataTransfer: MockDataTransfer,
    ClipboardEvent: MockClipboardEvent,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    HTMLTextAreaElement: { prototype: {} },
    HTMLInputElement: { prototype: {} },
  };
  doc.defaultView = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const file of ['base.js', 'gemini.js', 'chatgpt.js', 'claude.js', 'grok.js', 'generic.js']) {
    const code = fs.readFileSync(path.join(ADAPTERS_DIR, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
  const ns = sandbox.__PromptRefineAdapters;
  ns.__doc = doc;
  ns.__selection = selection;
  ns.__docEvents = docEvents;
  return ns;
}

test('matches Gemini, ChatGPT, and Claude hosts cleanly', () => {
  const geminiNs = loadAdapters('gemini.google.com');
  assert.equal(geminiNs.list.find((a) => a.matchesHost('gemini.google.com')).id, 'gemini');

  const chatgptNs = loadAdapters('chatgpt.com');
  assert.equal(chatgptNs.list.find((a) => a.matchesHost('chatgpt.com')).id, 'chatgpt');
  assert.equal(chatgptNs.list.find((a) => a.matchesHost('chat.openai.com')).id, 'chatgpt');

  const claudeNs = loadAdapters('claude.ai');
  assert.equal(claudeNs.list.find((a) => a.matchesHost('claude.ai')).id, 'claude');

  const grokNs = loadAdapters('grok.com');
  assert.equal(grokNs.list.find((a) => a.matchesHost('grok.com')).id, 'grok');
  assert.equal(grokNs.list.find((a) => a.matchesHost('sub.grok.com')).id, 'grok');
  assert.equal(grokNs.list.some((a) => a.matchesHost('notgrok.com')), false);
});

test('reads multiline contenteditable text, replaces safely, verifies, and supports Undo', () => {
  const editor = createMockElement('div', { contenteditable: 'true' });
  const p1 = createMockElement('p', { text: 'fix my react app\u200B' });
  const p2 = createMockElement('p', { text: 'it keeps crashing' });
  editor.appendChild(p1);
  editor.appendChild(p2);

  const ns = loadAdapters('claude.ai', { 'div.ProseMirror[contenteditable="true"]': [editor] });
  const adapter = ns.list.find((a) => a.id === 'claude');
  const found = adapter.findInput();
  assert.equal(found, editor);

  const original = adapter.readText(found);
  assert.equal(original, 'fix my react app\nit keeps crashing');

  let inputFired = false;
  editor.addEventListener('input', () => {
    inputFired = true;
  });

  const refined = 'Objective: Debug React crash\nContext: App crashes repeatedly\nOutput: Root cause and minimal fix';
  const replaceRes = adapter.replaceText(found, refined);
  assert.equal(replaceRes.ok, true);
  assert.equal(inputFired, true);
  assert.equal(adapter.verifyText(found, refined).ok, true);

  // Undo restoration
  const undoRes = adapter.replaceText(found, original);
  assert.equal(undoRes.ok, true);
  assert.equal(adapter.readText(found), original);
});

test('detects embedded attachments inside composer to prevent destructive overwrite', () => {
  const editorWithImage = createMockElement('div', { contenteditable: 'true', _attachments: true });
  const ns = loadAdapters('gemini.google.com', { 'rich-textarea .ql-editor[contenteditable="true"]': [editorWithImage] });
  const adapter = ns.list.find((a) => a.id === 'gemini');
  assert.equal(adapter.hasAttachments(editorWithImage), true);
});

test('generic adapter prefers focused textarea and replaces cleanly', () => {
  const ta = createMockElement('textarea', { value: 'explain binary search' });
  const ns = loadAdapters('perplexity.ai', {}, ta);
  const found = ns.generic.findInput();
  assert.equal(found, ta);
  assert.equal(ns.generic.readText(found), 'explain binary search');

  const res = ns.generic.replaceText(found, 'Explain binary search with intuition, invariants, and complexity.');
  assert.equal(res.ok, true);
  assert.equal(res.strategy, 'textarea-setter');
  assert.equal(ta.value, 'Explain binary search with intuition, invariants, and complexity.');
});

test('ChatGPT adapter picks bottom-most visible composer and skips hidden/sr-only nodes', () => {
  const canvasDoc = createMockElement('div', {
    contenteditable: 'true',
    rect: { width: 600, height: 400, top: 60, bottom: 460, left: 100, right: 700 },
  });
  const srOnly = createMockElement('textarea', {
    rect: { width: 1, height: 1, top: 0, bottom: 1, left: 0, right: 1 },
  });
  const ariaHidden = createMockElement('div', {
    contenteditable: 'true',
    'aria-hidden': 'true',
    rect: { width: 500, height: 60, top: 700, bottom: 760, left: 100, right: 600 },
  });
  const bottomComposer = createMockElement('div', {
    contenteditable: 'true',
    rect: { width: 500, height: 60, top: 620, bottom: 680, left: 100, right: 600 },
  });
  bottomComposer.id = 'prompt-textarea';
  bottomComposer.className = 'ProseMirror foo';

  const ns = loadAdapters('chatgpt.com', {
    'form div.ProseMirror[contenteditable="true"]': [canvasDoc, ariaHidden, bottomComposer],
    'main form textarea': [srOnly],
  });
  const adapter = ns.list.find((a) => a.id === 'chatgpt');
  const found = adapter.findInput();
  assert.equal(found, bottomComposer);
  assert.equal(adapter.describe(found), 'div#prompt-textarea.ProseMirror.foo');
});

test('readElementText skips script/style/svg nodes in structural fallback', () => {
  const editor = createMockElement('div', { contenteditable: 'true' });
  editor.appendChild(createMockElement('style', { text: '.hidden { color: red; }' }));
  editor.appendChild(createMockElement('script', { text: 'window.__BIG_STATE = "' + 'x'.repeat(2000) + '";' }));
  editor.appendChild(createMockElement('p', { text: 'hey there i built it' }));

  const ns = loadAdapters('chatgpt.com', { '#prompt-textarea[contenteditable="true"]': [editor] });
  const adapter = ns.list.find((a) => a.id === 'chatgpt');
  assert.equal(adapter.readText(editor), 'hey there i built it');
});

test('selection helper extracts and replaces only the highlighted range in a textarea', () => {
  const ta = createMockElement('textarea', { value: 'HEADER\nfix this bug pls\nFOOTER' });
  ta.selectionStart = 7;
  ta.selectionEnd = 23;
  const ns = loadAdapters('perplexity.ai', {}, ta);

  const sel = ns.generic.getSelection(ta);
  assert.ok(sel);
  assert.equal(sel.text, 'fix this bug pls');

  const res = ns.generic.replaceSelection(ta, sel, 'Debug the bug and explain root cause.');
  assert.equal(res.ok, true);
  assert.equal(ta.value, 'HEADER\nDebug the bug and explain root cause.\nFOOTER');
});

test('Gemini and ChatGPT adapters extract bounded recent turns; generic returns empty', () => {
  const longStage1Prompt =
    'Role: Senior DSA Instructor.\n' +
    'Intro filler text. '.repeat(35) +
    '\n**LeetCode Problem:** [Find Center of Star Graph](https://leetcode.com/problems/find-center-of-star-graph/description/)\n' +
    'More teaching instructions. '.repeat(45) +
    '\nBegin with Stage 1 only.';

  const u1 = createMockElement('user-query', { text: longStage1Prompt });
  const a1 = createMockElement('message-content', { text: 'Stage 1: A graph has vertices and edges, like five cities connected by roads.' });
  const geminiNs = loadAdapters('gemini.google.com', { 'user-query, model-response message-content': [u1, a1] });
  const geminiAdapter = geminiNs.list.find((a) => a.id === 'gemini');
  const gCtx = geminiAdapter.getRecentContext({ maxTurns: 4, maxChars: 2800 });
  assert.match(gCtx, /User: Role: Senior DSA Instructor/);
  assert.match(gCtx, /Find Center of Star Graph/, 'Long turn compressor must preserve problem name & URL from middle');
  assert.match(gCtx, /leetcode\.com\/problems\/find-center-of-star-graph/);
  assert.match(gCtx, /Assistant: Stage 1: A graph has vertices and edges/);

  const cu1 = createMockElement('div', { 'data-message-author-role': 'user', text: 'Explain star graph' });
  const ca1 = createMockElement('div', { 'data-message-author-role': 'assistant', text: 'One center node connects to all others.' });
  const chatNs = loadAdapters('chatgpt.com', {
    '[data-message-author-role="user"], [data-message-author-role="assistant"]': [cu1, ca1],
  });
  const chatCtx = chatNs.list.find((a) => a.id === 'chatgpt').getRecentContext();
  assert.match(chatCtx, /User: Explain star graph/);
  assert.match(chatCtx, /Assistant: One center node connects to all others\./);

  const genNs = loadAdapters('example.com');
  assert.equal(genNs.generic.getRecentContext(), '');
});

test('verifyReplacement strictly rejects appended or duplicated original + refined text', () => {
  const editor = createMockElement('div', { contenteditable: 'true' });
  const ns = loadAdapters('gemini.google.com', { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] });
  const { verifyReplacement } = ns.base;

  const original = 'fix react crash';
  const refined = 'Objective: Identify the root cause of the React crash and provide a minimal, tested patch.';

  // Original prepended before refined (the classic Gemini append bug)
  editor.appendChild(createMockElement('p', { text: `${original}${refined}` }));
  assert.equal(verifyReplacement(editor, refined).ok, false);

  // Refined appended with trailing original
  editor.textContent = '';
  editor.appendChild(createMockElement('p', { text: `${refined} ${original}` }));
  assert.equal(verifyReplacement(editor, refined).ok, false);

  // Duplicated refined prompt
  editor.textContent = '';
  editor.appendChild(createMockElement('p', { text: `${refined}\n${refined}` }));
  assert.equal(verifyReplacement(editor, refined).ok, false);

  // Exact match passes
  editor.textContent = '';
  editor.appendChild(createMockElement('p', { text: refined }));
  assert.equal(verifyReplacement(editor, refined).ok, true);
});

test('Quill-like editor that appends on first execCommand halts immediately without double-inserting', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'help me debug this' }));

  const execCalls = [];
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd, _ui, value) {
        execCalls.push({ cmd, value });
        if (cmd === 'insertText') {
          // Simulate Quill ignoring stale selection and appending at cursor instead of replacing
          editor.appendChild(createMockElement('p', { text: value }));
          return true;
        }
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  const adapter = ns.list.find((a) => a.id === 'gemini');
  const refined = 'Objective: Debug the issue.\n\nConstraints: Keep the fix minimal.';
  const res = adapter.replaceText(editor, refined, { selectAfter: true });

  assert.equal(res.ok, false);
  assert.equal(res.mutated, true);
  assert.equal(execCalls.filter((c) => c.cmd === 'insertText').length, 1, 'Must stop after first mutating insert to prevent double-paste');
  assert.equal(execCalls.some((c) => c.cmd === 'delete'), false, 'Must not clear/retry on top of a mutated editor');
});

test('Phase 2 clears once via execCommand delete when Phase 1 strategies are complete no-ops', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'stale draft' }));

  const execCalls = [];
  let cleared = false;
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd, _ui, value) {
        execCalls.push(cmd);
        if (cmd === 'delete') {
          cleared = true;
          while (editor.firstChild) editor.removeChild(editor.firstChild);
          editor.classList.add('ql-blank');
          return true;
        }
        if (cmd === 'insertText' && cleared) {
          editor.appendChild(createMockElement('p', { text: value }));
          return true;
        }
        return false; // Phase 1 no-op
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  const adapter = ns.list.find((a) => a.id === 'gemini');
  const refined = 'Clean replacement prompt.';
  const res = adapter.replaceText(editor, refined, { selectAfter: true });

  assert.equal(res.ok, true);
  assert.equal(res.atomic, false);
  assert.equal(res.selected, true);
  assert.equal(execCalls.includes('delete'), true);
  assert.equal(adapter.readText(editor), refined);
});

test('replaceText on textarea prefers atomic execCommand (Ctrl+Z compatible) and selects full text', () => {
  const ta = createMockElement('textarea', { value: 'rough prompt' });
  let cmdCalled = false;
  const ns = loadAdapters('perplexity.ai', {}, ta, {
    execCommand(cmd, _ui, value) {
      if (cmd === 'insertText') {
        cmdCalled = true;
        // Replace active selection range (should be full 0..len)
        ta.value = ta.value.slice(0, ta.selectionStart) + value + ta.value.slice(ta.selectionEnd);
        return true;
      }
      return false;
    },
  });
  ta.ownerDocument = ns.__doc;

  const refined = 'Objective: Explain binary search clearly.\nOutput: Steps and complexity.';
  const res = ns.generic.replaceText(ta, refined, { selectAfter: true });

  assert.equal(cmdCalled, true);
  assert.equal(res.ok, true);
  assert.equal(res.strategy, 'textarea-execCommand');
  assert.equal(res.selected, true);
  assert.equal(ta.value, refined);
  assert.equal(ta.selectionStart, 0);
  assert.equal(ta.selectionEnd, refined.length);
});

test('readElementText preserves exact multiline whitespace, punctuation, and restores verbatim on Undo', () => {
  const exactOriginal = '  Line 1: keep indent & punctuation! #todo\n\nLine 3: <code> *star*  ';
  const ta = createMockElement('textarea', { value: exactOriginal });
  const ns = loadAdapters('perplexity.ai', {}, ta);
  ta.ownerDocument = ns.__doc;

  assert.equal(ns.generic.readText(ta), exactOriginal);

  const refined = 'Paragraph 1.\n\nParagraph 2 with details.\n\nParagraph 3.';
  const r1 = ns.generic.replaceText(ta, refined, { selectAfter: true });
  assert.equal(r1.ok, true);
  assert.equal(ta.selectionStart, 0);
  assert.equal(ta.selectionEnd, refined.length);

  // Restore Original
  const r2 = ns.generic.replaceText(ta, exactOriginal, { selectAfter: true });
  assert.equal(r2.ok, true);
  assert.equal(ns.generic.readText(ta), exactOriginal);
  assert.equal(ta.selectionStart, 0);
  assert.equal(ta.selectionEnd, exactOriginal.length);
});

test('replaceElementText updates ql-blank class when clearing vs inserting in plain contenteditable', () => {
  const editor = createMockElement('div', { contenteditable: 'true' });
  editor.appendChild(createMockElement('p', { text: 'hello' }));
  const ns = loadAdapters('example.com', {}, editor);
  editor.ownerDocument = ns.__doc;

  assert.equal(ns.base.clearContentEditable(editor), true);
  assert.equal(editor.classList.contains('ql-blank'), true);

  const res = ns.base.replaceElementText(editor, 'New prompt');
  assert.equal(res.ok, true);
  assert.equal(editor.classList.contains('ql-blank'), false);
});

test('framework editors (.ql-editor / .ProseMirror) never wipe raw DOM nodes or return fake-positive dom writes', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'keep me safe' }));

  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        if (cmd === 'delete') {
          // Simulate Quill clearing content during Phase 2 while insertText fails
          while (editor.firstChild) editor.removeChild(editor.firstChild);
          editor.classList.add('ql-blank');
          return true;
        }
        // insertText fails / does nothing
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  const adapter = ns.list.find((a) => a.id === 'gemini');
  assert.equal(ns.base.isFrameworkEditor(editor), true);

  const res = adapter.replaceText(editor, 'original prompt to restore');
  assert.equal(res.ok, false, 'Must NOT return fake-positive raw DOM write on Quill');

  // Also test clearContentEditable with no execCommand: must NOT wipe DOM nodes on Quill
  const editor2 = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor2.appendChild(createMockElement('p', { text: 'do not remove child' }));
  const ns2 = loadAdapters('gemini.google.com', { 'rich-textarea .ql-editor[contenteditable="true"]': [editor2] }, editor2);
  editor2.ownerDocument = ns2.__doc;
  assert.equal(ns2.base.clearContentEditable(editor2), false);
  assert.equal(editor2.childNodes.length, 1, 'Must preserve Quill DOM child nodes');
});

test('Phase 1 tries atomic paste before destructive clearContentEditable on framework editors', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'refined draft' }));

  const calls = [];
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        calls.push(cmd);
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  // Minimal ClipboardEvent + DataTransfer polyfill in VM
  editor.addEventListener('paste', (ev) => {
    calls.push('paste');
    const txt = ev.clipboardData.getData('text/plain');
    editor.textContent = '';
    editor.appendChild(ns.__doc.createElement('p')).textContent = txt;
  });

  const adapter = ns.list.find((a) => a.id === 'gemini');
  const res = adapter.replaceText(editor, 'original draft');
  assert.equal(res.ok, true);
  assert.equal(res.strategy, 'paste');
  assert.equal(res.atomic, true);
  assert.equal(calls.includes('delete'), false, 'Phase 1 must succeed via atomic paste without calling delete');
  assert.equal(calls.includes('insertText'), false, 'Gemini must prefer atomic paste without firing execCommand first');
});

test('tryNativeUndo invokes execCommand undo and strictly verifies expectedText', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'refined text' }));

  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        if (cmd === 'undo') {
          editor.textContent = '';
          editor.appendChild(ns.__doc.createElement('p')).textContent = 'original text';
          return true;
        }
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  const adapter = ns.list.find((a) => a.id === 'gemini');
  assert.equal(adapter.tryUndo(editor, 'wrong text').ok, false);
  // Reset back and test matching expected text
  editor.textContent = '';
  editor.appendChild(createMockElement('p', { text: 'refined text' }));
  const okRes = adapter.tryUndo(editor, 'original text');
  assert.equal(okRes.ok, true);
  assert.equal(okRes.strategy, 'native-undo');
});

test('async Quill paste calling preventDefault is never double-pasted and settles cleanly via replaceTextAsync', async () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'old draft' }));

  const events = [];
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        events.push(cmd);
        return false; // execCommand no-op
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  let pasteCount = 0;
  editor.addEventListener('paste', (ev) => {
    pasteCount += 1;
    events.push(`paste#${pasteCount}`);
    ev.preventDefault();
    const txt = ev.clipboardData.getData('text/plain');
    // Simulate Quill flushing paste asynchronously after 20ms (appends if fired twice!)
    setTimeout(() => {
      if (pasteCount === 1) editor.textContent = '';
      editor.appendChild(ns.__doc.createElement('p')).textContent = txt;
    }, 20);
  });

  const adapter = ns.list.find((a) => a.id === 'gemini');
  const refined = 'Please provide a solution in C++ for Find the Center of a Star Graph.';
  const res = await adapter.replaceTextAsync(editor, refined, { selectAfter: true, settleTimeoutMs: 200 });

  assert.equal(pasteCount, 1, 'Must NEVER fire a second paste after preventDefault()');
  assert.equal(events.includes('delete'), false, 'Must NEVER run clear/delete after claimed paste');
  assert.equal(res.ok, true);
  assert.equal(res.strategy, 'paste');
  assert.equal(res.selected, true);
  assert.equal(adapter.readText(editor), refined);
});

test('execCommand that mutates editor without passing sync verify stops immediately so paste never appends copy 2', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'old draft' }));

  let pasteCount = 0;
  const refined = 'Please provide a solution in C++ for Find the Center of a Star Graph.';
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        if (cmd === 'insertText') {
          // Simulate execCommand writing text while keeping old prefix so strict verify fails
          editor.appendChild(ns.__doc.createElement('p')).textContent = refined;
          return true;
        }
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;
  editor.addEventListener('paste', (ev) => {
    pasteCount += 1;
    ev.preventDefault();
  });

  const res = ns.base.replaceElementText(editor, refined, {
    preferredOrder: ['execCommand', 'paste', 'dom'],
    selectAfter: true,
  });

  assert.equal(pasteCount, 0, 'Must NEVER fire paste after execCommand already inserted candidate text');
  assert.equal(res.ok, false);
  assert.equal(res.mutated, true);
});

test('Grok adapter detects Tiptap/ProseMirror composer, anchors on form[data-composer], replaces cleanly, and supports Undo', async () => {
  const formRect = { width: 640, height: 56, top: 420, bottom: 476, left: 200, right: 840 };
  const innerRect = { width: 520, height: 24, top: 436, bottom: 460, left: 248, right: 768 };

  const composerForm = createMockElement('form', { rect: formRect });
  const editor = createMockElement('div', {
    contenteditable: 'true',
    classes: ['tiptap', 'ProseMirror'],
    rect: innerRect,
  });
  editor.closest = (sel) => (sel.includes('form[data-composer]') ? composerForm : null);
  editor.appendChild(createMockElement('p', { text: 'grok rough draft' }));

  const ns = loadAdapters(
    'grok.com',
    {
      'form[data-composer] [data-query-bar-editor][contenteditable="true"]': [editor],
    },
    null,
    {
      execCommand(cmd) {
        if (cmd === 'undo') {
          editor.textContent = '';
          editor.appendChild(ns.__doc.createElement('p')).textContent = 'grok rough draft';
          return true;
        }
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  // Simulate Tiptap/ProseMirror paste handler replacing selected content cleanly
  let pasteCount = 0;
  editor.addEventListener('paste', (ev) => {
    pasteCount += 1;
    ev.preventDefault();
    const txt = ev.clipboardData.getData('text/plain');
    editor.textContent = '';
    editor.appendChild(ns.__doc.createElement('p')).textContent = txt;
  });

  const adapter = ns.list.find((a) => a.id === 'grok');
  assert.ok(adapter);
  assert.equal(adapter.findInput(), editor);
  assert.deepEqual(adapter.getAnchorRect(editor), formRect, 'FAB anchor must align to outer rounded composer form');
  assert.equal(adapter.getRecentContext(), '', 'No unverified conversation selectors should run');

  const refined = 'Clear, structured prompt for Grok.\n\nKeep the explanation concise.';
  const res = await adapter.replaceTextAsync(editor, refined, { selectAfter: true });
  assert.equal(pasteCount, 1);
  assert.equal(res.ok, true);
  assert.equal(res.strategy, 'paste');
  assert.equal(res.atomic, true);
  assert.equal(res.selected, true);
  assert.equal(adapter.readText(editor), refined);

  const undoRes = adapter.tryUndo(editor, 'grok rough draft');
  assert.equal(undoRes.ok, true);
  assert.equal(undoRes.strategy, 'native-undo');
});

test('prevented beforeinput with deferred DOM insert stops immediately so paste never double-inserts', async () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'my react app crashes' }));

  let pasteCount = 0;
  let execCount = 0;
  const refined = 'I have a React app that crashes with a TypeError in useEffect. Please help debug it.';
  const ns = loadAdapters(
    'example.com',
    {},
    editor,
    {
      execCommand(cmd, _ui, value) {
        if (cmd === 'insertText') {
          execCount += 1;
          const ev = { type: 'beforeinput', defaultPrevented: true };
          editor.dispatchEvent(ev);
          // Simulate editor committing asynchronously after beforeinput preventDefault()
          setTimeout(() => {
            editor.textContent = '';
            editor.appendChild(ns.__doc.createElement('p')).textContent = value;
          }, 20);
          return false;
        }
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;
  editor.addEventListener('paste', (ev) => {
    pasteCount += 1;
    ev.preventDefault();
    const txt = ev.clipboardData.getData('text/plain');
    editor.appendChild(ns.__doc.createElement('p')).textContent = txt;
  });

  const res = await ns.base.replaceElementTextAsync(editor, refined, {
    preferredOrder: ['execCommand', 'paste', 'dom'],
    selectAfter: true,
    settleTimeoutMs: 250,
  });

  assert.equal(execCount, 1);
  assert.equal(pasteCount, 0, 'Must NEVER fire paste after prevented beforeinput on execCommand');
  assert.equal(res.ok, true);
  assert.equal(res.strategy, 'execCommand');
  assert.equal(ns.base.readElementText(editor), refined);
});

test('execCommand returning true on a framework editor with unchanged DOM halts instead of racing paste', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'old draft' }));

  let pasteCount = 0;
  const ns = loadAdapters(
    'example.com',
    {},
    editor,
    {
      execCommand(cmd) {
        return cmd === 'insertText'; // returns true, DOM commits asynchronously
      },
    }
  );
  editor.ownerDocument = ns.__doc;
  editor.addEventListener('paste', (ev) => {
    pasteCount += 1;
    ev.preventDefault();
  });

  const res = ns.base.replaceElementText(editor, 'Refined prompt text.', {
    preferredOrder: ['execCommand', 'paste', 'dom'],
  });

  assert.equal(pasteCount, 0, 'Must NOT fire paste when framework editor accepted execCommand');
  assert.equal(res.ok, false);
  assert.equal(res.pending, true);
});

test('paste that clears DOM synchronously without preventDefault stops before Phase 2 retry', async () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'old draft' }));

  let pasteCount = 0;
  let deleteCount = 0;
  const refined = 'Single copy settled asynchronously after sync clear.';
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        if (cmd === 'delete') deleteCount += 1;
        return false;
      },
    }
  );
  editor.ownerDocument = ns.__doc;
  editor.addEventListener('paste', (ev) => {
    pasteCount += 1;
    // Intentionally do NOT call ev.preventDefault() — simulate clearing now and inserting async
    editor.textContent = '';
    const txt = ev.clipboardData.getData('text/plain');
    setTimeout(() => {
      editor.appendChild(ns.__doc.createElement('p')).textContent = txt;
    }, 20);
  });

  const adapter = ns.list.find((a) => a.id === 'gemini');
  const res = await adapter.replaceTextAsync(editor, refined, { selectAfter: true, settleTimeoutMs: 250 });

  assert.equal(pasteCount, 1);
  assert.equal(deleteCount, 0);
  assert.equal(res.ok, true);
  assert.equal(adapter.readText(editor), refined);
});

test('Phase 2 aborts instead of appending when clearContentEditable cannot clear a framework editor', () => {
  const editor = createMockElement('div', { contenteditable: 'true', classes: ['ql-editor'] });
  editor.appendChild(createMockElement('p', { text: 'keep original intact' }));

  let insertCalls = 0;
  let deleteCalls = 0;
  const ns = loadAdapters(
    'gemini.google.com',
    { 'rich-textarea .ql-editor[contenteditable="true"]': [editor] },
    editor,
    {
      execCommand(cmd) {
        if (cmd === 'insertText') insertCalls += 1;
        if (cmd === 'delete') deleteCalls += 1;
        return false; // neither delete nor insertText clears/writes
      },
    }
  );
  editor.ownerDocument = ns.__doc;

  const adapter = ns.list.find((a) => a.id === 'gemini');
  const res = adapter.replaceText(editor, 'REFINED');

  assert.equal(res.ok, false);
  assert.equal(res.strategy, 'clear-failed');
  assert.equal(deleteCalls, 1, 'Should attempt controlled delete once');
  assert.equal(insertCalls, 1, 'Must never retry insertText in Phase 2 on an uncleared framework editor');
  assert.equal(adapter.readText(editor), 'keep original intact');
});
