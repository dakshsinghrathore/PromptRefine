/**
 * Relevance filter and directive-sanitizer for optional conversation context.
 * Prevents instructions from an earlier, separate task (e.g., a 7-stage teaching blueprint
 * or "Stage 1 only" rule) from contaminating a new, self-contained user draft.
 *
 * Pure local heuristics: zero network calls, zero extra LLM requests.
 */

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'have', 'will', 'would',
  'could', 'should', 'what', 'when', 'where', 'which', 'about', 'just', 'like', 'some', 'more',
  'make', 'give', 'want', 'need', 'help', 'please', 'okay', 'very', 'good', 'best', 'better',
  'right', 'away', 'using', 'used', 'also', 'can', 'you', 'are', 'was', 'were', 'been', 'being',
  'does', 'did', 'not', 'but', 'how', 'why', 'its', 'our', 'their', 'there', 'here', 'then',
  'think', 'always', 'never', 'really', 'something', 'things', 'because', 'trying', 'approach',
  'question', 'problem', 'solution', 'problems', 'solving', 'solve', 'code', 'prompt', 'write',
]);

// Broad domain words that alone do NOT prove two turns belong to the same task
const GENERIC_DOMAIN_WORDS = new Set([
  'leetcode', 'python', 'javascript', 'typescript', 'java', 'cpp', 'react', 'node',
  'algorithm', 'algorithms', 'dsa', 'data', 'structure', 'structures', 'programming',
  'coding', 'software', 'app', 'project', 'api', 'database', 'query', 'error', 'debug',
  'function', 'loop', 'array', 'graph', 'graphs', 'email', 'message', 'readme', 'docs',
]);

// Lines belonging to an earlier task's formatting/persona/stage instructions (never carry forward implicitly)
const PRIOR_DIRECTIVE_PATTERNS = [
  /^\s*#+\s*(?:role|teaching methodology|strict teaching rules|your ultimate objective|stage\s+\d+)\b/i,
  /\b(?:begin with stage \d+ only|stage \d+ only|do not jump ahead|do not proceed to (?:other|later|the next) stages?|do not reveal the (?:complete )?solution)\b/i,
  /\b(?:progressive teaching blueprint|outlined in the playbook|pause at important milestones|wait for my response before proceeding)\b/i,
  /\b(?:treat me as a (?:complete )?beginner|never assume prior knowledge|for every new technical term|use (?:extremely simple.*)?analogies and.*ascii diagrams)\b/i,
  /\b(?:you are a senior prompt architect|act as an? (?:exceptionally )?(?:experienced|senior|world-class|expert))\b/i,
  /\b(?:strict teaching rules|do not dump the entire explanation)\b/i,
];

// Strong anaphoric references showing a draft genuinely depends on prior conversation turns
const ANAPHORA_REGEX =
  /\b(?:it|its|that|those|these|above|previous|earlier|same|latter|former|this one|that one|the code|this code|that code|the solution|this solution|that approach|this approach|the error|this error|that error|the problem|this problem|that problem|the routes|these routes|the endpoint|that function|this function|that file|the output|my previous)\b/i;

const CONTINUATION_LEAD_REGEX =
  /^(?:ok|okay|alright|great|nice|cool|got it|thanks|thank you|now|also|and|but|so|next|continue|yes|yep|no|nope|sure|wait|actually|please|can you also|make it|turn it|change it|update it|refactor it|explain that|show me that|give me the code|convert it)\b/i;

function parseTurns(rawContext) {
  if (!rawContext || typeof rawContext !== 'string') return [];
  const trimmed = rawContext.trim();
  if (!trimmed) return [];

  const blocks = trimmed.split(/\n{2,}(?=(?:User|Assistant|Turn):)/);
  const turns = [];
  for (const block of blocks) {
    const match = block.match(/^(User|Assistant|Turn):\s*([\s\S]*)$/);
    if (match) {
      const text = match[2].trim();
      if (text) turns.push({ role: match[1], text });
    } else if (block.trim()) {
      turns.push({ role: 'Turn', text: block.trim() });
    }
  }
  return turns;
}

function extractTopicTerms(text) {
  if (!text || typeof text !== 'string') return { specific: new Set(), all: new Set(), urls: new Set() };
  const urls = new Set((text.match(/https?:\/\/[^\s)\]]+/g) || []).map((u) => u.toLowerCase().replace(/[.,;]+$/, '')));
  const tokens = text
    .toLowerCase()
    .replace(/https?:\/\/[^\s)\]]+/g, ' ')
    .replace(/[^a-z0-9+#._-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));

  const specific = new Set();
  const all = new Set();
  for (const t of tokens) {
    all.add(t);
    if (!GENERIC_DOMAIN_WORDS.has(t)) {
      specific.add(t);
    }
  }
  return { specific, all, urls };
}

function stripPriorDirectives(text) {
  const lines = text.split('\n');
  const kept = [];
  let strippedCount = 0;

  for (const line of lines) {
    if (PRIOR_DIRECTIVE_PATTERNS.some((re) => re.test(line))) {
      strippedCount += 1;
      continue;
    }
    kept.push(line);
  }

  return {
    cleaned: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    strippedCount,
  };
}

function detectFollowUp(draft, wordCount) {
  const trimmed = (draft || '').trim();
  if (!trimmed) return false;
  const hasAnaphora = ANAPHORA_REGEX.test(trimmed);
  const hasContinuationLead = CONTINUATION_LEAD_REGEX.test(trimmed);

  // Explicit short continuation/follow-up (e.g., "ok can you give me the code in cpp...")
  if (wordCount <= 28 && (hasAnaphora || hasContinuationLead)) {
    return true;
  }
  // Very short elliptical prompt inside an active chat (e.g., "in python", "with edge cases")
  if (wordCount <= 8 && !/[?]$/.test(trimmed) && !/\b(explain|what is|compare|write a readme)\b/i.test(trimmed)) {
    return true;
  }
  // Longer draft that explicitly opens with a reference to prior turn
  if (/^(?:based on (?:the )?(?:above|previous)|using (?:that|the previous)|for (?:that|the same|the above)|continue (?:with|from))\b/i.test(trimmed)) {
    return true;
  }
  return false;
}

function countOverlap(setA, setB) {
  let count = 0;
  for (const item of setA) {
    if (setB.has(item)) count += 1;
  }
  return count;
}

/**
 * Filters raw conversation context down to only task-relevant historical facts,
 * stripping meta-instructions from earlier unrelated prompts.
 *
 * @returns {{
 *   filteredContext: string,
 *   usedContext: boolean,
 *   isFollowUp: boolean,
 *   droppedTurns: number,
 *   strippedDirectiveLines: number,
 *   hadPriorDirectives: boolean,
 *   reason: string
 * }}
 */
export function filterConversationContext({ draft, rawContext = '', hint = null, maxChars = 2800 }) {
  const turns = parseTurns(rawContext);
  if (turns.length === 0) {
    return {
      filteredContext: '',
      usedContext: false,
      isFollowUp: false,
      droppedTurns: 0,
      strippedDirectiveLines: 0,
      hadPriorDirectives: false,
      reason: 'no_context',
    };
  }

  const wordCount = hint?.wordCount ?? (draft || '').trim().split(/\s+/).filter(Boolean).length;
  const isFollowUp = detectFollowUp(draft, wordCount);
  const draftTerms = extractTopicTerms(draft);
  const isSelfContainedOpinion = hint?.group === 'conversational' && !isFollowUp;

  const retained = [];
  let droppedTurns = 0;
  let strippedDirectiveLines = 0;
  let hadPriorDirectives = false;

  for (const turn of turns) {
    const turnHasDirectives = PRIOR_DIRECTIVE_PATTERNS.some((re) => re.test(turn.text));
    if (turnHasDirectives) hadPriorDirectives = true;

    const turnTerms = extractTopicTerms(turn.text);
    const urlOverlap = countOverlap(draftTerms.urls, turnTerms.urls);
    const specificOverlap = countOverlap(draftTerms.specific, turnTerms.specific);
    const allOverlap = countOverlap(draftTerms.all, turnTerms.all);

    let keep = false;
    if (isFollowUp) {
      // Keep recent turns to resolve anaphora/elliptical continuations
      keep = true;
    } else if (urlOverlap > 0) {
      keep = true;
    } else if (!isSelfContainedOpinion && specificOverlap >= 2) {
      keep = true;
    } else if (isSelfContainedOpinion && specificOverlap >= 3 && !turnHasDirectives) {
      // Even for opinion questions, keep only tightly topical non-directive background
      keep = true;
    } else if (!isSelfContainedOpinion && allOverlap >= 4 && !turnHasDirectives) {
      keep = true;
    }

    if (!keep) {
      droppedTurns += 1;
      continue;
    }

    // Always strip directive/stage/role boilerplate from historical turns unless the draft
    // explicitly asks to continue stages (e.g., "go to stage 2", "next stage")
    const explicitlyContinuesStages = /\b(?:stage\s*\d+|next stage|continue (?:the )?lesson|keep teaching)\b/i.test(draft || '');
    let cleanedText = turn.text;
    if (turnHasDirectives && !explicitlyContinuesStages) {
      const stripped = stripPriorDirectives(turn.text);
      cleanedText = stripped.cleaned;
      strippedDirectiveLines += stripped.strippedCount;
    }

    if (!cleanedText) {
      droppedTurns += 1;
      continue;
    }
    retained.push({ role: turn.role, text: cleanedText });
  }

  if (retained.length === 0) {
    return {
      filteredContext: '',
      usedContext: false,
      isFollowUp: false,
      droppedTurns,
      strippedDirectiveLines,
      hadPriorDirectives,
      reason: isSelfContainedOpinion ? 'self_contained_opinion_dropped_unrelated' : 'unrelated_history_dropped',
    };
  }

  const formatted = [];
  let total = 0;
  for (let i = retained.length - 1; i >= 0; i -= 1) {
    const entry = `${retained[i].role}: ${retained[i].text}`;
    if (total + entry.length > maxChars && formatted.length > 0) break;
    const clipped = entry.length > maxChars ? entry.slice(entry.length - maxChars) : entry;
    formatted.unshift(clipped);
    total += clipped.length + 2;
  }

  return {
    filteredContext: formatted.join('\n\n').trim(),
    usedContext: true,
    isFollowUp,
    droppedTurns,
    strippedDirectiveLines,
    hadPriorDirectives,
    reason: isFollowUp ? 'followup_reference' : 'topic_overlap',
  };
}
