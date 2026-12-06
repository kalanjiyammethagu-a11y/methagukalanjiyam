import crypto from "node:crypto";

const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com",
  "10minutemail.net",
  "burnermail.io",
  "dispostable.com",
  "fakeinbox.com",
  "getairmail.com",
  "getnada.com",
  "guerrillamail.biz",
  "guerrillamail.com",
  "guerrillamail.de",
  "guerrillamail.info",
  "guerrillamail.net",
  "guerrillamail.org",
  "harakirimail.com",
  "inboxbear.com",
  "mailcatch.com",
  "maildrop.cc",
  "mailinator.com",
  "mailinator.net",
  "mailnesia.com",
  "mintemail.com",
  "mohmal.com",
  "mytemp.email",
  "sharklasers.com",
  "spam4.me",
  "temp-mail.io",
  "temp-mail.org",
  "tempail.com",
  "tempmail.com",
  "tempmail.net",
  "tempmailo.com",
  "throwawaymail.com",
  "trashmail.com",
  "trashmail.net",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
]);

function getFormTokenSecret(): string {
  return (
    process.env.AUTH_SECRET ||
    process.env.RAZORPAY_KEY_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "methagu-dev-form-token-secret"
  );
}

export function normalizeEmailAddress(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Canonical mailbox key used for abuse-prevention rate limits:
 * collapses Gmail/Googlemail `+alias` and dot tricks into the underlying mailbox.
 */
export function canonicalMailboxKey(email: string): string {
  const norm = normalizeEmailAddress(email);
  const atIdx = norm.indexOf("@");
  if (atIdx <= 0) return norm;
  let local = norm.slice(0, atIdx);
  let domain = norm.slice(atIdx + 1);
  if (domain === "googlemail.com") domain = "gmail.com";

  const plusIdx = local.indexOf("+");
  if (plusIdx > 0) {
    local = local.slice(0, plusIdx);
  }
  if (domain === "gmail.com") {
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

export function isDisposableEmailDomain(email: string): boolean {
  const norm = normalizeEmailAddress(email);
  const atIdx = norm.indexOf("@");
  if (atIdx < 0) return false;
  const domain = norm.slice(atIdx + 1);
  return DISPOSABLE_DOMAINS.has(domain);
}

export function issueFormSubmitToken(nowMs: number = Date.now()): string {
  const ts = String(nowMs);
  const sig = crypto
    .createHmac("sha256", getFormTokenSecret())
    .update(`ft:${ts}`)
    .digest("hex")
    .slice(0, 32);
  return `${ts}.${sig}`;
}

export function verifyFormSubmitToken(
  token: string | undefined | null,
  minElapsedMs = 1200,
  maxAgeMs = 2 * 60 * 60_000,
  nowMs: number = Date.now()
): { valid: boolean; reason?: string } {
  if (!token || typeof token !== "string") {
    return { valid: false, reason: "missing_token" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) return { valid: false, reason: "malformed_token" };
  const [tsStr, sig] = parts;
  const ts = Number(tsStr);
  if (!Number.isFinite(ts) || !sig) return { valid: false, reason: "malformed_token" };

  const expectedSig = crypto
    .createHmac("sha256", getFormTokenSecret())
    .update(`ft:${tsStr}`)
    .digest("hex")
    .slice(0, 32);

  if (expectedSig.length !== sig.length) return { valid: false, reason: "invalid_signature" };
  const eq = crypto.timingSafeEqual(Buffer.from(expectedSig, "utf8"), Buffer.from(sig, "utf8"));
  if (!eq) return { valid: false, reason: "invalid_signature" };

  const elapsed = nowMs - ts;
  if (elapsed < minElapsedMs) return { valid: false, reason: "submitted_too_fast" };
  if (elapsed > maxAgeMs) return { valid: false, reason: "token_expired" };

  return { valid: true };
}

const OBVIOUS_BOT_UA_RE = /(?:^|\s)(curl|wget|python-requests|python-urllib|scrapy|httpie|libwww-perl|go-http-client)\//i;

export function checkInvisibleBotFilters(params: {
  honeypot?: unknown;
  formToken?: string | null;
  userAgent?: string | null;
}): { ok: boolean; reason?: string } {
  if (typeof params.honeypot === "string" && params.honeypot.trim().length > 0) {
    return { ok: false, reason: "honeypot_triggered" };
  }
  if (params.userAgent && OBVIOUS_BOT_UA_RE.test(params.userAgent)) {
    return { ok: false, reason: "automated_user_agent" };
  }
  if (params.formToken !== undefined && params.formToken !== null) {
    const check = verifyFormSubmitToken(params.formToken);
    if (!check.valid) {
      return { ok: false, reason: check.reason || "invalid_form_token" };
    }
  }
  return { ok: true };
}
