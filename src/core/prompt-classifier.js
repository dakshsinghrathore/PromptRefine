/**
 * Lightweight, zero-cost heuristic classifier that provides a soft task-category prior
 * to the LLM refinement engine and short-circuits trivial conversational inputs.
 */

const TRIVIAL_INPUTS = new Set([
  'ok',
  'okay',
  'yes',
  'no',
  'yep',
  'nope',
  'sure',
  'thanks',
  'thank you',
  'thx',
  'ty',
  'got it',
  'continue',
  'go on',
  'next',
  'proceed',
  'sounds good',
  'looks good',
  'lgtm',
  'hi',
  'hello',
  'hey',
  'bye',
  'done',
]);

/** @type {Array<{ category: string, group: string, patterns: RegExp[] }>} */
const CATEGORY_RULES = [
  // Software Development
  {
    category: 'debugging',
    group: 'software_development',
    patterns: [
      /\b(debug|bug|error|exception|traceback|stack ?trace|crash|fix|broken|not working|doesn't work|fails?|failing|typeerror|referenceerror|nullpointer|segfault|undefined is not|500|404|403|401|cors)\b/i,
    ],
  },
  {
    category: 'security_audit',
    group: 'software_development',
    patterns: [
      /\b(security|vuln|vulnerability|xss|csrf|sql injection|ssrf|auth(?:entication|orization)|jwt|owasp|pen ?test|exploit|sanitize|threat model|audit)\b/i,
    ],
  },
  {
    category: 'performance',
    group: 'software_development',
    patterns: [
      /\b(optimi[sz]e|performance|slow|latency|bottleneck|memory leak|cpu|profiling|benchmark|cache|caching|n\+1|re-?render|bundle size)\b/i,
    ],
  },
  {
    category: 'code_review',
    group: 'software_development',
    patterns: [
      /\b(code review|review (?:my|this) code|refactor|clean up|best practices|code smell|maintainable|readable|pr review)\b/i,
    ],
  },
  {
    category: 'software_architecture',
    group: 'software_development',
    patterns: [
      /\b(architect(?:ure)?|system design|microservices?|monolith|scalab(?:le|ility)|schema|database design|folder structure|tech stack|design pattern|mvp design|diagram)\b/i,
    ],
  },
  {
    category: 'api_integration',
    group: 'software_development',
    patterns: [
      /\b(api|webhook|rest|graphql|grpc|oauth|sdk|endpoint|fetch|axios|rate limit|curl|postman|stripe|supabase|firebase|openai api|groq|gemini api)\b/i,
    ],
  },
  {
    category: 'coding',
    group: 'software_development',
    patterns: [
      /\b(write (?:a |me )?(?:code|script|function|class|component|query|regex)|implement|build|create (?:a |an )?(?:app|website|api|extension|cli|tool|component|script)|python|javascript|typescript|react|next\.?js|vue|node|sql|rust|go|java|c\+\+|html|css|bash|powershell)\b/i,
    ],
  },

  // Learning and Education
  {
    category: 'dsa',
    group: 'learning_education',
    patterns: [
      /\b(dsa|data structures?|algorithms?|leetcode|dynamic programming|dp|dfs|bfs|dijkstra|binary tree|bst|trie|heap|linked list|hash ?map|two pointers?|sliding window|backtracking|time complexity|space complexity|big[ -]?o)\b/i,
    ],
  },
  {
    category: 'interview_prep',
    group: 'learning_education',
    patterns: [
      /\b(interview|mock interview|behavioral|system design interview|star method|resume|hr question|coding round)\b/i,
    ],
  },
  {
    category: 'tutorial',
    group: 'learning_education',
    patterns: [
      /\b(tutorial|step[- ]by[- ]step|walk ?through|guide me|from scratch|hands[- ]on|roadmap|how to start learning)\b/i,
    ],
  },
  {
    category: 'learning',
    group: 'learning_education',
    patterns: [
      /\b(explain|what is|how does|why does|learn|understand|concept|difference between|eli5|intuition|mental model|beginner|teach me)\b/i,
    ],
  },

  // Research and Analysis
  {
    category: 'product_comparison',
    group: 'research_analysis',
    patterns: [
      /\b(compare|comparison|vs\.?|versus|pros and cons|trade[- ]?offs?|alternatives?|which (?:one|is better)|best tool for)\b/i,
    ],
  },
  {
    category: 'market_research',
    group: 'research_analysis',
    patterns: [
      /\b(market|competitor|pricing|business model|tam|sam|som|moneti[sz]e|demand|validation|startup idea|customer)\b/i,
    ],
  },
  {
    category: 'technical_research',
    group: 'research_analysis',
    patterns: [
      /\b(research|investigate|benchmark|paper|survey|evidence|cite|sources|deep dive|evaluate|feasibility|literature)\b/i,
    ],
  },

  // Writing and Communication
  {
    category: 'email',
    group: 'writing_communication',
    patterns: [
      /\b(email|mail|subject line|cold email|follow[- ]up email|reply to (?:this )?email|outreach)\b/i,
    ],
  },
  {
    category: 'social_media',
    group: 'writing_communication',
    patterns: [
      /\b(linkedin|twitter|tweet|x thread|instagram|caption|post about|youtube (?:title|script|description)|reddit post)\b/i,
    ],
  },
  {
    category: 'documentation',
    group: 'writing_communication',
    patterns: [
      /\b(readme|docs|documentation|docstring|jsdoc|changelog|release notes|prd|rfc|spec document|technical writing)\b/i,
    ],
  },
  {
    category: 'message',
    group: 'writing_communication',
    patterns: [
      /\b(slack|teams message|discord|dm|whatsapp|text message|apologize|polite(?:ly)?|rephrase|tone)\b/i,
    ],
  },

  // Planning and Decision-Making / General Productivity
  {
    category: 'planning',
    group: 'general_productivity',
    patterns: [
      /\b(plan|schedule|timeline|milestones?|checklist|agenda|study plan|project plan|sprint|roadmap)\b/i,
    ],
  },
  {
    category: 'brainstorming',
    group: 'general_productivity',
    patterns: [
      /\b(brainstorm|ideas?|names? for|creative ways|angles|concepts|suggest|options for)\b/i,
    ],
  },
  {
    category: 'problem_solving',
    group: 'general_productivity',
    patterns: [
      /\b(help me decide|stuck on|how should i|approach to|strategy|solve|figure out)\b/i,
    ],
  },
];

// Explicit cues that the user is asking for advice, an opinion, or a sanity check
// (should stay natural & conversational even if technical topics like LeetCode or STL appear)
const OPINION_ADVICE_PATTERNS = [
  /\b(?:do you think|what do you think|am i doing (?:it |this )?(?:right|correct(?:ly)?)|is (?:it|that|this) (?:the )?(?:right|correct|good|bad) (?:approach|way|habit|idea)|should i always|is it okay (?:if|to)|honest opinion|your take|your thoughts|good practice|worth it|makes? sense)\b/i,
];

// Explicit deliverable/build cues that mean the draft is NOT merely a conversational opinion check
const EXPLICIT_TASK_PATTERNS = [
  /\b(?:write (?:a |me )?(?:code|script|function|class|component|readme|email|post|plan|docs)|implement|build|create (?:a |an )?|debug|fix (?:this|my)|refactor|review (?:my|this) code|audit|design (?:a |the )?(?:system|schema|architecture|api)|step[- ]by[- ]step tutorial|teach me .* from (?:zero|scratch)|compare .* vs\.?|research|investigate)\b/i,
];

// Explicit request for progressive / from-scratch / interactive staged teaching
const EXPLICIT_TEACHING_PATTERNS = [
  /\b(?:teach me\b.*\b(?:from (?:zero|scratch)|step[- ]by[- ]step|beginner|basics)|from (?:zero|scratch)\b.*\b(?:teach|learn|guide)|stage[- ]by[- ]stage|interactive(?:ly)? (?:lesson|teach|tutor)|don'?t (?:jump ahead|reveal the solution)|pause (?:after|between) (?:each )?(?:stage|step))\b/i,
];

// Deep/complex task cues that genuinely justify multi-section specs in Engineering mode
const DEEP_SCOPE_PATTERNS = [
  /\b(?:architect(?:ure)?|system design|microservices?|schema|database design|ci\/?cd|pipeline|security audit|vulnerability|threat model|memory leak|load tests?|multi-provider|full (?:plan|spec|audit|review)|production|scalable|end[- ]to[- ]end|implementation plan|acceptance criteria|benchmark|market demand|competitor pricing|feasibility|roadmap|launch checklist|risk plan|conflict resolution)\b/i,
];

// Detects casual repetition / rambling worth tightening without inflating
function detectRepetition(raw) {
  const sentences = raw
    .toLowerCase()
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/[^a-z0-9\s]/g, '').trim())
    .filter((s) => s.length >= 20);
  if (sentences.length < 3) return false;

  const contentWords = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  if (contentWords.length < 24) return false;

  const uniqueRatio = new Set(contentWords).size / contentWords.length;
  return uniqueRatio < 0.62;
}

/**
 * Classifies a raw prompt draft into a soft intent/category prior and computes
 * a proportionate refinement depth (`light` | `moderate` | `deep`).
 *
 * @param {string} draft
 * @returns {{
 *   category: string,
 *   group: string,
 *   isTrivial: boolean,
 *   wordCount: number,
 *   charCount: number,
 *   hasCode: boolean,
 *   looksAmbiguous: boolean,
 *   isConversational: boolean,
 *   requestsStructuredTeaching: boolean,
 *   requestsDeepStructure: boolean,
 *   isWellFormed: boolean,
 *   hasRepetition: boolean,
 *   recommendedDepth: 'light' | 'moderate' | 'deep'
 * }}
 */
export function classifyPrompt(draft) {
  const raw = typeof draft === 'string' ? draft.trim() : '';
  const charCount = raw.length;
  const words = raw ? raw.split(/\s+/) : [];
  const wordCount = words.length;

  const normalized = raw.toLowerCase().replace(/[.!?,;:]+$/g, '').trim();
  const isTrivial =
    charCount === 0 ||
    TRIVIAL_INPUTS.has(normalized) ||
    (wordCount <= 2 && charCount <= 10 && !/[?/]/.test(raw) && !/\b(dsa|sql|api|jwt|css|bug)\b/i.test(raw));

  const hasCode =
    /```[\s\S]*```/.test(raw) ||
    /[{};]\s*\n/.test(raw) ||
    /\b(function|const|let|var|def |class |import |SELECT |FROM |async |await )\b/.test(raw);

  const hasOpinionCue = OPINION_ADVICE_PATTERNS.some((re) => re.test(raw));
  const hasExplicitTask = EXPLICIT_TASK_PATTERNS.some((re) => re.test(raw));
  const requestsStructuredTeaching = EXPLICIT_TEACHING_PATTERNS.some((re) => re.test(raw));
  const requestsDeepStructure = DEEP_SCOPE_PATTERNS.some((re) => re.test(raw));
  const hasRepetition = detectRepetition(raw);

  let best = { category: 'general', group: 'general_productivity', score: 0 };

  for (const rule of CATEGORY_RULES) {
    let score = 0;
    for (const pattern of rule.patterns) {
      const matches = raw.match(new RegExp(pattern.source, pattern.flags + (pattern.global ? '' : 'g')));
      if (matches) {
        score += Math.min(matches.length, 3);
      }
    }
    if (score > best.score) {
      best = { category: rule.category, group: rule.group, score };
    }
  }

  // Conversational opinion / advice / sanity-check detection:
  // Keeps questions like "Do you think when solving LeetCode problems I should always..."
  // natural & conversational instead of classifying them into a rigid teaching workflow.
  const isSimpleOpinionCheck =
    !isTrivial &&
    !hasCode &&
    !requestsStructuredTeaching &&
    !hasExplicitTask &&
    hasOpinionCue;

  const isSimpleStandaloneQuestion =
    !isTrivial &&
    !hasCode &&
    !requestsStructuredTeaching &&
    !hasExplicitTask &&
    !requestsDeepStructure &&
    best.group !== 'research_analysis' &&
    best.group !== 'writing_communication' &&
    best.category !== 'planning' &&
    best.category !== 'brainstorming' &&
    best.category !== 'problem_solving' &&
    best.category !== 'interview_prep' &&
    best.category !== 'tutorial' &&
    best.category !== 'debugging' &&
    /\?/.test(raw) &&
    wordCount <= 45 &&
    /^(?:do|does|did|is|are|was|were|can|could|should|would|will|what|why|how|when|where|which)\b/i.test(raw);

  // Preserve product_comparison & problem_solving ("help me decide") from being swallowed
  const isConversational =
    isSimpleOpinionCheck ||
    (isSimpleStandaloneQuestion && best.category === 'general');

  if (isSimpleOpinionCheck && best.category !== 'product_comparison' && best.category !== 'problem_solving') {
    best = { category: 'conversational_question', group: 'conversational', score: best.score + 1 };
  } else if (isConversational) {
    best = { category: 'conversational_question', group: 'conversational', score: 1 };
  }

  // Detect already clean, well-structured prompts that need minimal editing
  const hasExplicitStructure = /(?:^|\n)\s*(?:#{1,3}\s+\S+|[-*]\s+\S+|\d+\.\s+\S+)/m.test(raw);
  const sentenceCount = raw.split(/[.!?]+/).filter((s) => s.trim().length > 8).length;
  const isWellFormed =
    !isTrivial &&
    !hasRepetition &&
    ((hasExplicitStructure && wordCount >= 18) ||
      (sentenceCount >= 2 && wordCount >= 18 && wordCount <= 120 && !/\b(pls|plz|idk|im |dont |cant |super messy|fix it)\b/i.test(raw)));

  // Flag very vague short requests that lack context/constraints
  const looksAmbiguous =
    !isTrivial &&
    !isConversational &&
    wordCount <= 12 &&
    !hasCode &&
    /\b(help|fix|improve|make|build|create|explain|better|this|it|something|stuff|project|app|idea)\b/i.test(raw);

  let recommendedDepth = 'moderate';
  if (isConversational || (isWellFormed && !requestsDeepStructure && !requestsStructuredTeaching)) {
    recommendedDepth = 'light';
  } else if (requestsDeepStructure || requestsStructuredTeaching || (wordCount >= 35 && hasExplicitTask)) {
    recommendedDepth = 'deep';
  }

  return {
    category: best.category,
    group: best.group,
    isTrivial,
    wordCount,
    charCount,
    hasCode,
    looksAmbiguous,
    isConversational,
    requestsStructuredTeaching,
    requestsDeepStructure,
    isWellFormed,
    hasRepetition,
    recommendedDepth,
  };
}

/**
 * Resolves the effective refinement depth ('light' | 'moderate' | 'deep')
 * by balancing the user's selected mode against the prompt's actual nature & complexity.
 */
export function resolveEffectiveDepth(mode, hint) {
  const normalized = typeof mode === 'string' ? mode.toLowerCase() : 'detailed';
  if (normalized === 'quick' || normalized === 'concise') {
    return 'light';
  }
  if (!hint) {
    return normalized === 'engineering' || normalized === 'blueprint' ? 'deep' : 'moderate';
  }
  if (hint.isConversational && !hint.requestsDeepStructure && !hint.requestsStructuredTeaching) {
    return 'light';
  }
  if (hint.isWellFormed && !hint.requestsDeepStructure && !hint.requestsStructuredTeaching && normalized !== 'engineering' && normalized !== 'blueprint') {
    return 'light';
  }
  if (normalized === 'engineering' || normalized === 'blueprint') {
    if (hint.requestsDeepStructure || hint.requestsStructuredTeaching || hint.group === 'software_development' || hint.group === 'research_analysis') {
      return 'deep';
    }
    return hint.wordCount >= 22 ? 'deep' : 'moderate';
  }
  return 'moderate';
}
