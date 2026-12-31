/**
 * Claude (claude.ai) adapter.
 * Verified editor pattern: ProseMirror div[contenteditable="true"].ProseMirror.
 * Prefers the active or bottom-most visible composer so artifacts/inline editors are ignored.
 */
(function registerClaudeAdapter(global) {
  const ns = global.__PromptRefineAdapters;
  if (!ns || !ns.base) return;

  const adapter = ns.base.createAdapter({
    id: 'claude',
    name: 'Claude',
    hosts: ['claude.ai'],
    selectors: [
      'fieldset div.ProseMirror[contenteditable="true"]',
      'div.ProseMirror[contenteditable="true"]',
      '[contenteditable="true"][data-placeholder*="Claude" i]',
      'div[contenteditable="true"][role="textbox"]',
    ],
    contextSelectors: [
      {
        selector: '[data-testid="user-message"], .font-claude-response, .font-claude-message',
        getRole: (node) => (node.getAttribute?.('data-testid') === 'user-message' ? 'user' : 'assistant'),
      },
    ],
    preferLast: true,
    // ProseMirror syncs reliably on paste events (with execCommand fallback).
    preferredOrder: ['paste', 'execCommand', 'dom'],
  });

  ns.list.push(adapter);
})(globalThis);
