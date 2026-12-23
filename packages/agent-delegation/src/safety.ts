/**
 * Best-effort, high-confidence credential detectors for outbound prompts and
 * diagnostic text. These patterns are deliberately narrow to avoid treating
 * ordinary source-code identifiers as secrets; they are a last-line hygiene
 * check, not a data-loss-prevention guarantee.
 */
const SECRET_PATTERNS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'private-key', pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/ },
  { label: 'openai-style-key', pattern: /(?:^|[^A-Za-z0-9])(?:sk|rk)-[A-Za-z0-9_-]{16,}/ },
  { label: 'github-token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { label: 'github-fine-grained-token', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: 'opencode-key', pattern: /\boc_sk_[A-Za-z0-9_-]{16,}\b/ },
  { label: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'slack-token', pattern: /\b(?:xox[baprs]|xapp)-[A-Za-z0-9-]{10,}\b/ },
  { label: 'bearer-token', pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/i },
  { label: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  {
    label: 'assigned-api-key',
    pattern: /\b(?:API_KEY|APIKEY|SECRET_KEY|ACCESS_TOKEN|AUTH_TOKEN)\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{12,}/,
  },
]

/** Return the matched high-confidence pattern label, or null. Never returns the matched value. */
export function detectOutboundSecret(text: string): string | null {
  for (const { label, pattern } of SECRET_PATTERNS) {
    if (pattern.test(text)) return label
  }
  return null
}

/** Redact high-confidence credential-like values and bound diagnostic text. */
export function redactSensitiveText(text: string, maxChars = 4096): string {
  let redacted = text
  for (const { label, pattern } of SECRET_PATTERNS) {
    const globalPattern = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`)
    redacted = redacted.replace(globalPattern, `[REDACTED:${label}]`)
  }
  return redacted.length <= maxChars ? redacted : redacted.slice(-maxChars)
}
