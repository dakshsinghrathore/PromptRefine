/**
 * Lightweight local output-quality validator & cosmetic sanitizer.
 * Zero extra LLM calls — catches empty outputs, truncation, duplication, malformed formatting,
 * accidental prompt-answering, and intent-anchor loss before text enters the user's chat box.
 */

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'have', 'will', 'would',
  'could', 'should', 'what', 'when', 'where', 'which', 'about', 'just', 'like', 'some', 'more',
  'make', 'give', 'want', 'need', 'help', 'please', 'okay', 'very', 'good', 'best', 'better',
  'right', 'away', 'using', 'used', 'also', 'can', 'you', 'are', 'was', 'were', 'been', 'being',
  'does', 'did', 'not', 'but', 'how', 'why', 'its', 'our', 'their', 'there', 'here', 'then',
]);

const WRAPPER_PREFIXES = [
  /^(?:here(?:'s| is)\s+(?:the\s+|your\s+)?(?:refined|improved|optimized|rewritten)\s+prompt\s*:?\s*\n?)/i,
  /^(?:refined\s+prompt\s*:\s*\n?)/i,
  /^(?:improved\s+prompt\s*:\s*\n?)/i,
];

const ANSWER_LEAK_PATTERNS = [
  /^(?:sure[,!]?\s+|certainly[,!]?\s+|of course[,!]?\s+)?here(?:'s| is)\s+(?:the\s+)?(?:(?:c\+\+|cpp|python|java|javascript|typescript|ts|js|rust|go)\s+)?(?:code|solution|answer|explanation)\b/i,
  /^```(?:cpp|c\+\+|python|java|javascript|js|ts|typescript)\s*\n/i,
];

const DANGLING_END_REGEX = /(?:\b(?:and|or|but|with|to|for|of|in|on|at|from|by|that|which|the|a|an|because|if|then)\s*$|[,:;(\[{]\s*$)/i;

/**
 * Cleans safe cosmetic wrappers without altering prompt meaning.
 */
export function sanitizeRefinedPrompt(text) {
  if (typeof text !== 'string') return '';
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // Strip wrapper phrases first (so a leading "Here is your refined prompt:" doesn't block outer fence stripping)
  for (const re of WRAPPER_PREFIXES) {
    cleaned = cleaned.replace(re, '').trim();
  }

  // Strip accidental single wrapping markdown fence around entire prompt (only if no inner fences)
  const fullFence = cleaned.match(/^```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```$/i);
  if (fullFence && fullFence[1] && !fullFence[1].includes('```')) {
    cleaned = fullFence[1].trim();
  }

  // Re-run prefix strip in case wrapper sat inside the outer markdown fence
  for (const re of WRAPPER_PREFIXES) {
    cleaned = cleaned.replace(re, '').trim();
  }

  // Collapse excessive blank lines
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  return cleaned;
}

/**
 * Extracts high-signal anchors (URLs, placeholders, filenames, code identifiers, keywords)
 * that must survive refinement to prove intent preservation.
 */
export function extractIntentAnchors(draft) {
  if (!draft || typeof draft !== 'string') {
    return { urls: [], placeholders: [], keywords: [] };
  }

  const urls = Array.from(new Set((draft.match(/https?:\/\/[^\s)\]]+/g) || []).map((u) => u.replace(/[.,;]+$/, ''))));
  const placeholders = Array.from(new Set(draft.match(/\[REDACTED_SECRET_\d+\]/g) || []));

  const tokens = draft
    .toLowerCase()
    .replace(/https?:\/\/[^\s)\]]+/g, ' ')
    .replace(/[^a-z0-9+#._-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

  const counts = new Map();
  for (const t of tokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }

  const keywords = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 8)
    .map(([w]) => w);

  return { urls, placeholders, keywords };
}

function hasUnclosedCodeFence(text) {
  const matches = text.match(/```/g);
  return Boolean(matches && matches.length % 2 === 1);
}

function detectDuplicateLinesOrSentences(text) {
  const warnings = [];
  const headings = text
    .split('\n')
    .map((l) => l.trim().toLowerCase())
    .filter((l) => /^#{1,4}\s+\S+/.test(l));

  const seenHeadings = new Set();
  for (const h of headings) {
    if (seenHeadings.has(h)) {
      warnings.push(`duplicate_heading:${h.slice(0, 40)}`);
      break;
    }
    seenHeadings.add(h);
  }

  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim().toLowerCase().replace(/\s+/g, ' '))
    .filter((s) => s.length >= 35);

  const seenSentences = new Set();
  let dupCount = 0;
  for (const s of sentences) {
    if (seenSentences.has(s)) {
      dupCount += 1;
    } else {
      seenSentences.add(s);
    }
  }
  if (dupCount > 0) {
    warnings.push(`duplicate_sentences:${dupCount}`);
  }
  return warnings;
}

/**
 * Validates a refined prompt locally with zero LLM calls.
 * Returns { valid, fatal, cleanedPrompt, score (0-100), issues[], warnings[], anchorCoverage }.
 */
export function validateRefinedPrompt({
  originalDraft,
  refinedPrompt,
  mode = 'detailed',
  taskGroup = 'general_productivity',
  hasThreadContext = false,
}) {
  const cleanedPrompt = sanitizeRefinedPrompt(refinedPrompt);
  const issues = [];
  const warnings = [];
  let score = 100;

  // 1. Empty output (fatal)
  if (!cleanedPrompt) {
    return {
      valid: false,
      fatal: true,
      cleanedPrompt: '',
      score: 0,
      issues: ['empty_output'],
      warnings: [],
      anchorCoverage: 0,
    };
  }

  // 2. Accidental LLM JSON leakage / malformed wrapper
  if (/^\s*\{[\s\S]*"refined_prompt"\s*:/.test(cleanedPrompt)) {
    issues.push('raw_json_leak');
    score -= 50;
  }

  // 3. Unclosed code fence (likely truncated)
  if (hasUnclosedCodeFence(cleanedPrompt)) {
    issues.push('unclosed_code_fence');
    score -= 35;
  }

  // 4. Truncated trailing fragment
  if (cleanedPrompt.length >= 40 && DANGLING_END_REGEX.test(cleanedPrompt)) {
    warnings.push('possible_truncation');
    score -= 18;
  }

  // 5. Accidental prompt-answering detection (fatal if raw code answer leaked)
  const draftHasCodeFence = /```/.test(originalDraft || '');
  const answeredPatternHit = ANSWER_LEAK_PATTERNS.some((re) => re.test(cleanedPrompt));
  if (answeredPatternHit && !draftHasCodeFence) {
    issues.push('answered_instead_of_refined');
    score -= 45;
  }

  // 6. Duplication detection
  const dupWarnings = detectDuplicateLinesOrSentences(cleanedPrompt);
  if (dupWarnings.length > 0) {
    warnings.push(...dupWarnings);
    score -= Math.min(20, dupWarnings.length * 10);
  }

  // 7. Intent preservation anchors (URLs, redacted secrets, core keywords)
  const anchors = extractIntentAnchors(originalDraft);
  const lowerOut = cleanedPrompt.toLowerCase();

  const missingSecrets = anchors.placeholders.filter((p) => !cleanedPrompt.includes(p));
  if (missingSecrets.length > 0) {
    issues.push('missing_redacted_placeholder');
    score -= 40;
  }

  const missingUrls = anchors.urls.filter((u) => !cleanedPrompt.includes(u));
  if (missingUrls.length > 0) {
    warnings.push('missing_url');
    score -= 15;
  }

  let matchedKeywords = 0;
  for (const kw of anchors.keywords) {
    // Allow minor inflection match (e.g. "debug" -> "debugging", "graph" -> "graphs")
    const stem = kw.length >= 6 ? kw.slice(0, kw.length - 1) : kw;
    if (lowerOut.includes(kw) || lowerOut.includes(stem)) {
      matchedKeywords += 1;
    }
  }
  const anchorCoverage =
    anchors.keywords.length > 0 ? matchedKeywords / anchors.keywords.length : 1;

  if (anchors.keywords.length >= 3 && anchorCoverage < 0.35 && !hasThreadContext) {
    warnings.push('low_intent_coverage');
    score -= 22;
  }

  // 8. Mode-aware structural checks (never penalize simple Quick prompts for being short)
  const wordCount = cleanedPrompt.split(/\s+/).filter(Boolean).length;
  const headingCount = (cleanedPrompt.match(/^#{1,4}\s+\S+/gm) || []).length;
  const hasListOrSteps = /(?:^|\n)\s*(?:[-*]|\d+\.)\s+\S+/m.test(cleanedPrompt);

  if (mode === 'detailed' && wordCount >= 45 && !hasListOrSteps && headingCount === 0) {
    warnings.push('missing_structure_detailed');
    score -= 10;
  }

  if (mode === 'engineering') {
    if (headingCount < 2) {
      warnings.push('missing_sections_engineering');
      score -= 16;
    }
    if (taskGroup === 'software_development' && !/\b(test|verif|validat|accept|criteria|deliverable|edge case|error)\b/i.test(cleanedPrompt)) {
      warnings.push('missing_verification_criteria');
      score -= 12;
    }
    if (taskGroup === 'learning_education' && !/\b(stage|step|example|dry run|complexit|pitfall|question)\b/i.test(cleanedPrompt)) {
      warnings.push('missing_learning_stages');
      score -= 12;
    }
  }

  // Reject fatal structural corruption so garbage never replaces the user's draft
  const fatal =
    issues.includes('empty_output') ||
    issues.includes('raw_json_leak') ||
    issues.includes('answered_instead_of_refined') ||
    (issues.includes('unclosed_code_fence') && !draftHasCodeFence);

  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    valid: !fatal,
    fatal,
    cleanedPrompt,
    score,
    issues,
    warnings,
    anchorCoverage: Number(anchorCoverage.toFixed(2)),
  };
}
