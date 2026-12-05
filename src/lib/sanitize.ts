/**
 * Server-safe lightweight HTML sanitization utility.
 * Strips script tags, iframes, inline event handlers (onclick, onerror, onload, etc.),
 * and dangerous protocols (javascript:, data:text/html).
 */

const DANGEROUS_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /<script\b[^>]*>/gi,
  /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
  /<iframe\b[^>]*>/gi,
  /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
  /<embed\b[^>]*>/gi,
  /<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi,
  /<svg\b[^>]*>/gi,
  /<math\b[^<]*(?:(?!<\/math>)<[^<]*)*<\/math>/gi,
  /<math\b[^>]*>/gi,
  /<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi,
  /<style\b[^>]*>/gi,
  /<(base|meta|link|form|details|marquee|body)\b[^>]*>/gi,
  /[\s/]on\w+\s*=\s*(?:'[^']*'|"[^"]*"|`[^`]*`|[^\s/>]+)/gi,
  /[\s/](href|src|formaction|xlink:href|poster|action|background)\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi,
  /[\s/]style\s*=\s*(?:'[^']*(?:expression|javascript:|vbscript:|url\s*\()[^']*'|"[^"]*(?:expression|javascript:|vbscript:|url\s*\()[^"]*")/gi,
];

function isDangerousUri(rawVal: string): boolean {
  const decoded = rawVal
    .replace(/&#x([0-9a-f]+);?/gi, (_: string, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/&#(\d+);?/g, (_: string, dec: string) =>
      String.fromCharCode(parseInt(dec, 10))
    )
    .replace(/[\s\x00-\x1f]/g, "")
    .toLowerCase();

  return (
    decoded.startsWith("javascript:") ||
    decoded.startsWith("vbscript:") ||
    decoded.startsWith("data:text/html") ||
    decoded.startsWith("data:image/svg")
  );
}

function stripUnsafeUrlAttributes(html: string): string {
  return html.replace(
    /([\s/])(href|src|formaction|xlink:href|poster|action|background)\s*=\s*(?:(['"])(.*?)\3|([^\s>"']+))/gi,
    (full, sep, attr, quote, quotedVal, unquotedVal) => {
      const rawVal = quotedVal ?? unquotedVal ?? "";
      if (isDangerousUri(rawVal)) {
        const q = quote || '"';
        return `${sep}${attr}=${q}#${q}`;
      }
      return full;
    }
  );
}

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
      if (pattern.source.includes("formaction|xlink:href")) {
        continue;
      }
      clean = clean.replace(pattern, "");
    }
    clean = stripUnsafeUrlAttributes(clean);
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

