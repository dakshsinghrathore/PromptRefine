/**
 * ChatGPT (chatgpt.com / chat.openai.com) adapter.
 * Modern ChatGPT uses ProseMirror (#prompt-textarea[contenteditable="true"]) inside the bottom <form>.
 * On /c/... threads, Canvas or editing blocks can also render ProseMirror editors earlier in the DOM,
 * so we prefer the bottom-most visible composer inside a <form> (or the currently focused composer).
 */
(function registerChatGptAdapter(global) {
  const ns = global.__PromptRefineAdapters;
  if (!ns || !ns.base) return;

  const adapter = ns.base.createAdapter({
    id: 'chatgpt',
    name: 'ChatGPT',
    hosts: ['chatgpt.com', 'chat.openai.com'],
    selectors: [
      'form #prompt-textarea[contenteditable="true"]',
      '#prompt-textarea[contenteditable="true"]',
      'form div.ProseMirror[contenteditable="true"]',
      'main form div[contenteditable="true"][role="textbox"]',
      'textarea#prompt-textarea',
      'main form textarea',
    ],
    contextSelectors: [
      {
        selector: '[data-message-author-role="user"], [data-message-author-role="assistant"]',
        getRole: (node) => (node.getAttribute?.('data-message-author-role') === 'user' ? 'user' : 'assistant'),
      },
      {
        selector: 'main article',
        getRole: () => 'context',
      },
    ],
    // When multiple editors exist (e.g., Canvas doc + bottom chat composer), pick the bottom-most one.
    preferLast: true,
    // ProseMirror intercepts synthetic paste events cleanly and keeps its document model in sync.
    preferredOrder: ['paste', 'execCommand', 'dom'],
  });

  ns.list.push(adapter);
})(globalThis);
