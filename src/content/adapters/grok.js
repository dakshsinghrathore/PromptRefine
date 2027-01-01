/**
 * Grok (grok.com) adapter.
 * Live composer verified on https://grok.com/ (Jan 2027):
 *   <form data-composer data-composer-surface="true">
 *     ...
 *     <div data-testid="chat-input">
 *       <div dir="ltr">
 *         <div contenteditable="true" role="textbox" aria-label="Message Grok"
 *              data-query-bar-editor="" class="tiptap ProseMirror ...">
 *
 * Avoids obfuscated grok-* utility classes. Conversation turn selectors are intentionally
 * omitted until inspected on an authenticated live conversation thread.
 */
(function registerGrokAdapter(global) {
  const ns = global.__PromptRefineAdapters;
  if (!ns || !ns.base) return;

  const adapter = ns.base.createAdapter({
    id: 'grok',
    name: 'Grok',
    hosts: ['grok.com'],
    selectors: [
      'form[data-composer] [data-query-bar-editor][contenteditable="true"]',
      '[data-testid="chat-input"] div.ProseMirror[contenteditable="true"]',
      'form[data-composer] div.tiptap.ProseMirror[contenteditable="true"]',
      'form[data-composer] div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"][aria-label="Message Grok"]',
      'div[contenteditable="true"][role="textbox"][aria-label*="Grok" i]',
      'form[data-composer] textarea',
    ],
    contextSelectors: [],
    preferLast: true,
    // Grok uses Tiptap/ProseMirror, which syncs cleanly on synthetic paste with execCommand fallback.
    preferredOrder: ['paste', 'execCommand', 'dom'],
  });

  // Anchor the floating Refine pill to the rounded composer form so it aligns above the right edge
  // without overlapping Grok's attach (+) or submit (↑) buttons inside the pill.
  const baseGetAnchorRect = adapter.getAnchorRect.bind(adapter);
  adapter.getAnchorRect = function getGrokAnchorRect(el = adapter.findInput()) {
    if (el && typeof el.closest === 'function') {
      try {
        const composerForm = el.closest('form[data-composer], [data-composer-surface="true"]');
        if (composerForm && typeof composerForm.getBoundingClientRect === 'function') {
          const rect = composerForm.getBoundingClientRect();
          if (rect && rect.width >= 120) return rect;
        }
      } catch {
        // fall back to inner textbox rect
      }
    }
    return baseGetAnchorRect(el);
  };

  ns.list.push(adapter);
})(globalThis);
