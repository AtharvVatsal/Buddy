/**
 * Replaces credentials in text before it is sent to a model. Pattern-based: well-known token formats, private key
 * blocks, credentials in URLs, and `password = …`-style assignments. Commit ids and ordinary words are left alone;
 * a generic "looks random" rule is deliberately not used, because shas and hashes would trip it.
 */
const MARK = "[redacted]";

const PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key ids
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g, // OpenAI, Anthropic and similar
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAIza[0-9A-Za-z_-]{35}/g, // Google API keys
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWTs
];
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi;
const ASSIGNMENT = /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|auth[_-]?token)(\s*[:=]\s*)(["']?)(?!\[redacted\])([^\s"']{8,})\3/gi;

export function redact(text: string): { text: string; count: number } {
  let count = 0;
  let out = text;
  for (const pattern of PATTERNS) {
    out = out.replace(pattern, () => {
      count++;
      return MARK;
    });
  }
  out = out.replace(URL_CREDENTIALS, (_m, scheme: string) => {
    count++;
    return `${scheme}${MARK}@`;
  });
  out = out.replace(ASSIGNMENT, (_m, name: string, sep: string, quote: string) => {
    count++;
    return `${name}${sep}${quote}${MARK}${quote}`;
  });
  return { text: out, count };
}
