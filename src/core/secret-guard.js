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
    name: 'OpenAI / API Secret Key',
    regex: /\bsk-(?:proj-)?[A-Za-z0-9_\-]{20,}\b/g,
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
    name: 'Database URI with Credentials',
    regex: /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^:\s/]+:[^@\s]+@[^\s]+/gi,
  },
  {
    name: 'Env Secret Assignment',
    regex: /(?:^|\n)\s*[A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY)\s*=\s*["']?([^\s"']{12,})["']?/gm,
    captureGroup: 1,
  },
];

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
      if (/^\[REDACTED_SECRET_\d+\]$/.test(target)) continue;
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
      // Avoid double-redacting an already masked placeholder (keeps redaction idempotent & lossless)
      if (/^\[REDACTED_SECRET_\d+\]$/.test(target)) {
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
