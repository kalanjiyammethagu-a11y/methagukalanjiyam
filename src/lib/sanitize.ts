/**
 * Server-safe lightweight HTML sanitization utility.
 * Strips script tags, iframes, inline event handlers (onclick, onerror, onload, etc.),
 * and dangerous protocols (javascript:, data:text/html).
 */

const DANGEROUS_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
  /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
  /<embed\b[^>]*>/gi,
  /<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi,
  /<math\b[^<]*(?:(?!<\/math>)<[^<]*)*<\/math>/gi,
  /<(base|meta|link|form)\b[^>]*>/gi,
  /\son\w+\s*=\s*(?:'[^']*'|"[^"]*"|`[^`]*`|[^\s>]+)/gi,
  /\s(href|src|formaction|xlink:href)\s*=\s*(?:'\s*(?:javascript|vbscript|data:text\/html)[^']*'|"[\s]*(?:javascript|vbscript|data:text\/html)[^"]*"|(?:javascript|vbscript|data:text\/html)[^\s>]+)/gi,
  /\sstyle\s*=\s*(?:'[^']*(?:expression|javascript:|vbscript:|url\s*\()[^']*'|"[^"]*(?:expression|javascript:|vbscript:|url\s*\()[^"]*")/gi,
];

export function sanitizeHtml(dirtyHtml: string): string {
  if (!dirtyHtml || typeof dirtyHtml !== "string") {
    return "";
  }

  let clean = dirtyHtml;
  let prev = "";
  let iterations = 0;
  // Loop to defeat nested tag evasion like <scr<script>ipt>
  while (clean !== prev && iterations < 5) {
    prev = clean;
    iterations++;
    for (const pattern of DANGEROUS_PATTERNS) {
      clean = clean.replace(pattern, "");
    }
  }

  return clean;
}

/**
 * Escapes characters for safe JSON serialization inside <script> tags.
 * Prevents </script> breakout attacks in JSON-LD structured data.
 */
export function safeJsonLdStringify(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

