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

  // General Productivity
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

/**
 * Classifies a raw prompt draft into a soft task hint.
 * @param {string} draft
 * @returns {{
 *   category: string,
 *   group: string,
 *   isTrivial: boolean,
 *   wordCount: number,
 *   charCount: number,
 *   hasCode: boolean,
 *   looksAmbiguous: boolean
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

  // Flag very vague short requests that lack context/constraints
  const looksAmbiguous =
    !isTrivial &&
    wordCount <= 12 &&
    !hasCode &&
    /\b(help|fix|improve|make|build|create|explain|better|this|it|something|stuff|project|app|idea)\b/i.test(raw);

  return {
    category: best.category,
    group: best.group,
    isTrivial,
    wordCount,
    charCount,
    hasCode,
    looksAmbiguous,
  };
}
