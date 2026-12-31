/**
 * Generic fallback adapter for unsupported/on-demand AI websites (e.g., Perplexity, DeepSeek, Grok).
 * Only activated when the user explicitly triggers Alt+Shift+P or context menu via activeTab.
 */
(function registerGenericAdapter(global) {
  const ns = global.__PromptRefineAdapters;
  if (!ns || !ns.base) return;

  const adapter = {
    id: 'generic',
    name: 'AI assistant',
    matchesHost() {
      return true;
    },
    findInput() {
      // 1. Prefer the currently focused editable element
      const active = global.document?.activeElement;
      if (active && (ns.base.isTextInput(active) || ns.base.isContentEditable(active)) && ns.base.isElementVisible(active)) {
        return active;
      }
      // 2. Fall back to visible chat-like editors
      return ns.base.findFirstVisible([
        'div.ProseMirror[contenteditable="true"]',
        'div.ql-editor[contenteditable="true"]',
        'textarea[placeholder*="ask" i]',
        'textarea[placeholder*="prompt" i]',
        'textarea[placeholder*="message" i]',
        'div[contenteditable="true"][role="textbox"]',
        'form textarea',
        'textarea',
      ]);
    },
    readText(el = this.findInput()) {
      return ns.base.readElementText(el);
    },
    getSelection(el = this.findInput()) {
      return ns.base.getSelectionInEditor(el);
    },
    replaceSelection(el, selectionInfo, text) {
      return ns.base.replaceSelectionInEditor(el, selectionInfo, text);
    },
    describe(el = this.findInput()) {
      return ns.base.describeElement(el);
    },
    getRecentContext() {
      // Never scrape arbitrary unknown webpages
      return '';
    },
    hasAttachments(el = this.findInput()) {
      return ns.base.hasEmbeddedAttachments(el);
    },
    replaceText(el, text, options = {}) {
      return ns.base.replaceElementText(el, text, { ...options, preferredOrder: ['paste', 'execCommand', 'dom'] });
    },
    replaceTextAsync(el, text, options = {}) {
      return ns.base.replaceElementTextAsync(el, text, { ...options, preferredOrder: ['paste', 'execCommand', 'dom'] });
    },
    tryUndo(el, expectedText) {
      return ns.base.tryNativeUndo(el, expectedText);
    },
    selectAll(el = this.findInput()) {
      return ns.base.selectAllText(el);
    },
    verifyText(el, expectedText) {
      return ns.base.verifyReplacement(el, expectedText);
    },
    getAnchorRect(el = this.findInput()) {
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      return el.getBoundingClientRect();
    },
  };

  ns.generic = adapter;
})(globalThis);
