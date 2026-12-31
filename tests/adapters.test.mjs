import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ADAPTERS_DIR = path.resolve(import.meta.dirname, '..', 'src', 'content', 'adapters');

function createMockElement(tagName, attrs = {}) {
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tagName.toUpperCase(),
    type: attrs.type || '',
    value: attrs.value || '',
    isContentEditable: attrs.contenteditable === 'true',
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
    },
    setSelectionRange() {},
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

function loadAdapters(hostname, selectorMap = {}, activeElement = null) {
  const doc = {
    activeElement,
    createElement: (tag) => createMockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, nodeValue: text, textContent: text }),
    createRange: () => ({ selectNodeContents() {}, collapse() {} }),
    querySelectorAll: (sel) => selectorMap[sel] || [],
    defaultView: null,
  };

  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
    }
  }
  class MockInputEvent extends MockEvent {}

  const sandbox = {
    location: { hostname },
    document: doc,
    window: { getSelection: () => ({ removeAllRanges() {}, addRange() {} }) },
    Event: MockEvent,
    InputEvent: MockInputEvent,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    HTMLTextAreaElement: { prototype: {} },
    HTMLInputElement: { prototype: {} },
  };
  doc.defaultView = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  for (const file of ['base.js', 'gemini.js', 'chatgpt.js', 'claude.js', 'generic.js']) {
    const code = fs.readFileSync(path.join(ADAPTERS_DIR, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
  return sandbox.__PromptRefineAdapters;
}

test('matches Gemini, ChatGPT, and Claude hosts cleanly', () => {
  const geminiNs = loadAdapters('gemini.google.com');
  assert.equal(geminiNs.list.find((a) => a.matchesHost('gemini.google.com')).id, 'gemini');

  const chatgptNs = loadAdapters('chatgpt.com');
  assert.equal(chatgptNs.list.find((a) => a.matchesHost('chatgpt.com')).id, 'chatgpt');
  assert.equal(chatgptNs.list.find((a) => a.matchesHost('chat.openai.com')).id, 'chatgpt');

  const claudeNs = loadAdapters('claude.ai');
  assert.equal(claudeNs.list.find((a) => a.matchesHost('claude.ai')).id, 'claude');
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
