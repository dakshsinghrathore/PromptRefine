/**
 * Client-side secret scanner and reversible redaction utility.
 * Runs locally before any prompt leaves the browser.
 * Note: Heuristic regex detection reduces accidental leaks; it cannot guarantee 100% recall.
 */

const SECRET_PATTERNS = [
  {
    name: 'Private Key Block',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  {
    name: 'Groq API Key',
    regex: /\bgsk_[A-Za-z0-9]{20,}\b/g,
  },
  {
    name: 'Anthropic API Key',
    regex: /\bsk-ant-[A-Za-z0-9_\-]{20,}\b/g,
  },
  {
    name: 'OpenAI / API Secret Key',
    regex: /\bsk-(?:proj-)?[A-Za-z0-9_\-]{20,}\b/g,
  },
  {
    name: 'xAI API Key',
    regex: /\bxai-[A-Za-z0-9_\-]{20,}\b/g,
  },
  {
    name: 'Hugging Face Token',
    regex: /\bhf_[A-Za-z0-9]{25,}\b/g,
  },
  {
    name: 'npm Access Token',
    regex: /\bnpm_[A-Za-z0-9]{30,}\b/g,
  },
  {
    name: 'SendGrid API Key',
    regex: /\bSG\.[A-Za-z0-9_\-]{16,}\.[A-Za-z0-9_\-]{20,}\b/g,
  },
  {
    name: 'Google API Key',
    regex: /\bAIza[0-9A-Za-z_\-]{30,}\b/g,
  },
  {
    name: 'GitHub Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
  },
  {
    name: 'AWS Access Key',
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    name: 'Slack Token',
    regex: /\bxox[baprs]-[A-Za-z0-9\-]{16,}\b/g,
  },
  {
    name: 'Bearer JWT',
    regex: /\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\b/g,
  },
  {
    name: 'Authorization Bearer Token',
    regex: /\bAuthorization\s*:\s*Bearer\s+([A-Za-z0-9_\-.~+/=]{16,})/gi,
    captureGroup: 1,
  },
  {
    name: 'Database URI with Credentials',
    regex: /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^:\s/]+:[^@\s]+@[^\s]+/gi,
  },
  {
    name: 'Env Secret Assignment',
    regex: /(?:^|[\s,;{])[A-Za-z0-9_]*(?:API_?KEY|SECRET|ACCESS_?TOKEN|AUTH_?TOKEN|TOKEN|PASSWORD|PASSWD|PRIVATE_?KEY)\s*[:=]\s*["']?([^\s"',;}]{12,})["']?/gim,
    captureGroup: 1,
    requireEntropy: true,
  },
];

function isIgnorablePlaceholder(value) {
  if (!value) return true;
  if (/^\[REDACTED_SECRET_\d+\]$/.test(value)) return true;
  if (/^<[^>]+>$/.test(value)) return true;
  if (/^(?:your[_-]|example[_-]|replace[_-]|dummy[_-]|placeholder|changeme|xxxxxxxx)/i.test(value)) return true;
  return false;
}

function shouldSkipMatch(rule, target) {
  if (isIgnorablePlaceholder(target)) return true;
  if (rule.requireEntropy) {
    // Avoid false-positives on plain lowercase English words in prose (e.g., "password=checkmyemail")
    const hasDigit = /\d/.test(target);
    const hasUpperAndLower = /[a-z]/.test(target) && /[A-Z]/.test(target);
    const hasSymbol = /[_\-.+/=:@]/.test(target);
    if (!hasDigit && !hasUpperAndLower && !hasSymbol) return true;
  }
  return false;
}

/**
 * Scans text for probable secrets without mutating input.
 * @param {string} text
 * @returns {{ hasSecrets: boolean, types: string[], count: number }}
 */
export function scanForSecrets(text) {
  if (!text || typeof text !== 'string') {
    return { hasSecrets: false, types: [], count: 0 };
  }

  const foundTypes = new Set();
  let count = 0;

  for (const rule of SECRET_PATTERNS) {
    const regex = new RegExp(rule.regex.source, rule.regex.flags);
    let match;
    while ((match = regex.exec(text)) !== null) {
      const target = rule.captureGroup && match[rule.captureGroup] ? match[rule.captureGroup] : match[0];
      if (shouldSkipMatch(rule, target)) continue;
      foundTypes.add(rule.name);
      count += 1;
      if (count > 25) break;
    }
  }

  return {
    hasSecrets: count > 0,
    types: Array.from(foundTypes),
    count,
  };
}

/**
 * Replaces detected secrets with reversible local placeholders.
 * @param {string} text
 * @returns {{ sanitizedText: string, map: Record<string, string>, types: string[], count: number }}
 */
export function redactSecrets(text) {
  if (!text || typeof text !== 'string') {
    return { sanitizedText: '', map: {}, types: [], count: 0 };
  }

  let sanitizedText = text;
  const map = {};
  const types = new Set();
  let index = 0;

  for (const rule of SECRET_PATTERNS) {
    const regex = new RegExp(rule.regex.source, rule.regex.flags);
    sanitizedText = sanitizedText.replace(regex, (fullMatch, captured) => {
      const target = rule.captureGroup && captured ? captured : fullMatch;
      // Avoid double-redacting an already masked placeholder or obvious template text
      if (shouldSkipMatch(rule, target)) {
        return fullMatch;
      }

      index += 1;
      const placeholder = `[REDACTED_SECRET_${index}]`;
      types.add(rule.name);

      if (rule.captureGroup && captured) {
        map[placeholder] = captured;
        return fullMatch.replace(captured, placeholder);
      }

      map[placeholder] = fullMatch;
      return placeholder;
    });
  }

  return {
    sanitizedText,
    map,
    types: Array.from(types),
    count: index,
  };
}

/**
 * Scans all outbound prompt surfaces (draft, personal profile, clarification answers)
 * and labels where each probable secret was found.
 */
export function scanFields({ draft = '', personalContext = '', clarificationAnswers = null } = {}) {
  const types = new Set();
  const sources = [];
  let count = 0;

  const draftScan = scanForSecrets(draft);
  if (draftScan.hasSecrets) {
    sources.push('draft');
    count += draftScan.count;
    draftScan.types.forEach((t) => types.add(t));
  }

  const profileScan = scanForSecrets(personalContext);
  if (profileScan.hasSecrets) {
    sources.push('personal_profile');
    count += profileScan.count;
    profileScan.types.forEach((t) => types.add(`${t} (in personal profile)`));
  }

  if (Array.isArray(clarificationAnswers) && clarificationAnswers.length > 0) {
    const combinedAnswers = clarificationAnswers
      .map((item) => `${item?.question || ''} ${item?.answer || ''}`)
      .join('\n');
    const answerScan = scanForSecrets(combinedAnswers);
    if (answerScan.hasSecrets) {
      sources.push('clarification_answers');
      count += answerScan.count;
      answerScan.types.forEach((t) => types.add(`${t} (in clarification answer)`));
    }
  }

  return {
    hasSecrets: count > 0,
    types: Array.from(types),
    count,
    sources,
  };
}

/**
 * Restores previously redacted local placeholders inside a refined prompt.
 * Never logs or transmits the restored values.
 * @param {string} refinedText
 * @param {Record<string, string>} map
 * @returns {string}
 */
export function restoreSecrets(refinedText, map) {
  if (!refinedText || !map || typeof map !== 'object') return refinedText || '';
  let output = refinedText;
  for (const [placeholder, originalValue] of Object.entries(map)) {
    output = output.split(placeholder).join(originalValue);
  }
  return output;
}
