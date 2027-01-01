/**
 * Google Gemini (gemini.google.com) adapter.
 * Verified editor pattern: <rich-textarea> wrapping Quill .ql-editor[contenteditable="true"].
 */
(function registerGeminiAdapter(global) {
  const ns = global.__PromptRefineAdapters;
  if (!ns || !ns.base) return;

  const adapter = ns.base.createAdapter({
    id: 'gemini',
    name: 'Google Gemini',
    hosts: ['gemini.google.com'],
    selectors: [
      'rich-textarea .ql-editor[contenteditable="true"]',
      'rich-textarea [contenteditable="true"]',
      'div[contenteditable="true"][aria-label*="prompt" i]',
      'div[contenteditable="true"][role="textbox"]',
      'textarea[aria-label*="prompt" i]',
    ],
    contextSelectors: [
      {
        selector: 'user-query, model-response message-content',
        getRole: (node) => (node.tagName?.toUpperCase() === 'USER-QUERY' ? 'user' : 'assistant'),
      },
      {
        selector: '.query-text, model-response .markdown, message-content .markdown',
        getRole: (node) => (node.classList?.contains?.('query-text') ? 'user' : 'assistant'),
      },
      {
        selector: '[data-test-id="user-query"], [data-test-id="model-response"]',
        getRole: (node) => (node.getAttribute?.('data-test-id') === 'user-query' ? 'user' : 'assistant'),
      },
    ],
    preferLast: true,
    // Quill's clipboard module intercepts synthetic paste cleanly in a single atomic Delta
    // (matching ChatGPT, Claude, and Grok), avoiding execCommand+paste race double-inserts.
    preferredOrder: ['paste', 'execCommand', 'dom'],
  });

  ns.list.push(adapter);
})(globalThis);
