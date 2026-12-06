import { describe, it, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  canonicalMailboxKey,
  checkInvisibleBotFilters,
  isDisposableEmailDomain,
  issueFormSubmitToken,
  normalizeEmailAddress,
  verifyFormSubmitToken,
} from "../../src/lib/abuse-protection.ts";
import {
  _setDistributedRateLimitAdapterForTests,
  checkDistributedRateLimit,
  extractTrustedClientIp,
} from "../../src/lib/distributed-rate-limit.ts";
import {
  _resetEmailQuotaForTests,
  _setEmailTransportForTests,
  getEmailQuotaStatus,
  sendEmail,
  type EmailSendPayload,
} from "../../src/lib/email.ts";

function walkRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkRouteFiles(full));
    } else if (entry === "route.ts") {
      out.push(full);
    }
  }
  return out;
}

describe("D3: Distributed Rate Limiting & Multi-Process Store", () => {
  afterEach(() => {
    _setDistributedRateLimitAdapterForTests(null);
  });

  it("enforces shared limit across simulated serverless isolates via DB adapter", async () => {
    const sharedCounters = new Map<string, number>();

    _setDistributedRateLimitAdapterForTests({
      async check(key, limit, windowSeconds) {
        const next = (sharedCounters.get(key) || 0) + 1;
        sharedCounters.set(key, next);
        return {
          allowed: next <= limit,
          remaining: Math.max(0, limit - next),
          retryAfterSeconds: next <= limit ? 0 : windowSeconds,
          store: "database",
        };
      },
    });

    const r1 = await checkDistributedRateLimit({ key: "signup:ip:1.2.3.4", limit: 2, windowSeconds: 3600 });
    const r2 = await checkDistributedRateLimit({ key: "signup:ip:1.2.3.4", limit: 2, windowSeconds: 3600 });
    const r3 = await checkDistributedRateLimit({ key: "signup:ip:1.2.3.4", limit: 2, windowSeconds: 3600 });

    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);
    assert.equal(r3.allowed, false);
    assert.equal(r3.retryAfterSeconds, 3600);
  });

  it("prefers platform-supplied IP headers before spoofable multi-hop lists", () => {
    const req = new NextRequest("https://methagukalanjiyam.in/api/auth/signup", {
      headers: {
        "x-vercel-forwarded-for": "203.0.113.45",
        "x-forwarded-for": "198.51.100.1, 203.0.113.45",
      },
    });
    assert.equal(extractTrustedClientIp(req), "203.0.113.45");
  });
});

describe("D3: Invisible Bot Filters, Disposable Domains & Mailbox Canonicalization", () => {
  it("normalizes Gmail dot/plus aliases and flags disposable domains", () => {
    assert.equal(normalizeEmailAddress("  USER+tag@Example.COM "), "user+tag@example.com");
    assert.equal(canonicalMailboxKey("j.doe+promo@gmail.com"), "jdoe@gmail.com");
    assert.equal(canonicalMailboxKey("j.doe+promo@googlemail.com"), "jdoe@gmail.com");
    assert.equal(canonicalMailboxKey("j.doe@customdomain.in"), "j.doe@customdomain.in");

    assert.equal(isDisposableEmailDomain("temp@mailinator.com"), true);
    assert.equal(isDisposableEmailDomain("user@yopmail.com"), true);
    assert.equal(isDisposableEmailDomain("reader@gmail.com"), false);
  });

  it("blocks honeypot fills, automated UAs, instant submissions (<2s), and tampered tokens", () => {
    // Honeypot filled
    const hp = checkInvisibleBotFilters({ honeypot: "http://spam.example", userAgent: "Mozilla/5.0" });
    assert.equal(hp.ok, false);
    assert.equal(hp.reason, "honeypot_triggered");

    // Automated UA
    const ua = checkInvisibleBotFilters({ honeypot: "", userAgent: "curl/8.4.0" });
    assert.equal(ua.ok, false);
    assert.equal(ua.reason, "automated_user_agent");

    // Signed token issued 5 seconds ago succeeds; token issued 0ms ago fails min-submit timing
    const oldTs = Date.now() - 5000;
    const validOldToken = issueFormSubmitToken(oldTs);
    assert.equal(verifyFormSubmitToken(validOldToken).valid, true);
    assert.equal(
      checkInvisibleBotFilters({ honeypot: "", formToken: validOldToken, userAgent: "Mozilla/5.0" }).ok,
      true
    );

    const instantToken = issueFormSubmitToken(Date.now());
    const instantRes = verifyFormSubmitToken(instantToken);
    assert.equal(instantRes.valid, false);
    assert.equal(instantRes.reason, "submitted_too_fast");

    const tamperedRes = verifyFormSubmitToken(`${validOldToken}x`);
    assert.equal(tamperedRes.valid, false);
  });
});

describe("D3/D5: Resend Free-Tier Global Quota Guard & Critical Reserve (Mock Transport)", () => {
  beforeEach(() => {
    _resetEmailQuotaForTests();
    process.env.EMAIL_QUOTA_GUARD = "true";
    process.env.RESEND_DAILY_CAP = "100";
    process.env.RESEND_MONTHLY_CAP = "3000";
    process.env.RESEND_CRITICAL_RESERVE = "15";
  });

  afterEach(() => {
    _setEmailTransportForTests(null);
    _resetEmailQuotaForTests();
    delete process.env.EMAIL_QUOTA_GUARD;
    delete process.env.RESEND_DAILY_CAP;
    delete process.env.RESEND_MONTHLY_CAP;
    delete process.env.RESEND_CRITICAL_RESERVE;
  });

  it("blocks NORMAL spam at (dailyCap - criticalReserve = 85) and preserves 15 slots for CRITICAL under 50 concurrent bursts", async () => {
    const dispatched: EmailSendPayload[] = [];
    _setEmailTransportForTests({
      async send(payload) {
        dispatched.push(payload);
        return { data: { id: `mock-${dispatched.length}` }, error: null };
      },
    });

    // Simulate small daily cap to test full 50-concurrent burst deterministically in memory
    process.env.RESEND_DAILY_CAP = "40";
    process.env.RESEND_CRITICAL_RESERVE = "10"; // NORMAL limit = 30, CRITICAL reserve = 10

    const normalPromises = Array.from({ length: 50 }, (_, i) =>
      sendEmail({
        to: `attacker+${i}@example.com`,
        subject: "Verify",
        html: "<p>v</p>",
        text: "v",
        priority: "NORMAL",
        tag: "verify_email",
      })
    );

    const normalResults = await Promise.all(normalPromises);
    const normalSent = normalResults.filter((r) => r.success).length;
    const normalBlocked = normalResults.filter((r) => !r.success && r.skippedReason).length;

    assert.equal(normalSent, 30);
    assert.equal(normalBlocked, 20);
    assert.equal(dispatched.length, 30);

    // Quota status must reflect critical_90 (30/40 = 75% >= 70% warn, or check exact alertLevel)
    const statusAfterNormal = await getEmailQuotaStatus();
    assert.equal(statusAfterNormal.dailyUsed, 30);
    assert.equal(statusAfterNormal.alertLevel, "warn_70");
    assert.equal(statusAfterNormal.tightenFactor, 0.5);

    // Remaining 10 CRITICAL slots must STILL succeed for Admin OTP / Order Receipts!
    const criticalPromises = Array.from({ length: 12 }, (_, i) =>
      sendEmail({
        to: `admin-${i}@methagukalanjiyam.in`,
        subject: "Admin OTP",
        html: "<p>otp</p>",
        text: "otp",
        priority: "CRITICAL",
        tag: "admin_otp",
      })
    );

    const criticalResults = await Promise.all(criticalPromises);
    const criticalSent = criticalResults.filter((r) => r.success).length;
    const criticalBlocked = criticalResults.filter((r) => !r.success).length;

    assert.equal(criticalSent, 10);
    assert.equal(criticalBlocked, 2);
    // Total emails sent to Resend transport NEVER exceeded dailyCap=40
    assert.equal(dispatched.length, 40);

    const finalStatus = await getEmailQuotaStatus();
    assert.equal(finalStatus.alertLevel, "critical_90");
    assert.equal(finalStatus.tightenFactor, 0.25);
  });
});

describe("D1/D2/D4 Static & Architectural Security Contracts", () => {
  it("enforces requireAdmin on EVERY /api/admin route and ADMIN_MFA_REQUIRED in auth-service", () => {
    const adminApiDir = path.resolve(process.cwd(), "src/app/api/admin");
    const routeFiles = walkRouteFiles(adminApiDir);
    assert.ok(routeFiles.length >= 20, `Expected >=20 admin routes, got ${routeFiles.length}`);

    for (const file of routeFiles) {
      const content = readFileSync(file, "utf8");
      assert.ok(
        content.includes("requireAdmin("),
        `Admin route missing requireAdmin guard: ${file}`
      );
    }

    const authServiceSrc = readFileSync(path.resolve(process.cwd(), "src/lib/auth-service.ts"), "utf8");
    assert.ok(authServiceSrc.includes("ADMIN_MFA_REQUIRED"));
    assert.ok(authServiceSrc.includes("mfa_verified"));
  });

  it("enforces D2 reset-password limits, scanner-safe confirm pages, and Host-header independence", () => {
    const forgotSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/auth/forgot-password/route.ts"),
      "utf8"
    );
    const resetRouteSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/auth/reset-password/route.ts"),
      "utf8"
    );
    const resetPageSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/reset-password/page.tsx"),
      "utf8"
    );
    const verifyRouteSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/auth/verify-email/route.ts"),
      "utf8"
    );
    const verifyPageSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/verify-email/page.tsx"),
      "utf8"
    );
    const ordersCreateSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/orders/create/route.ts"),
      "utf8"
    );
    const ordersVerifySrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/orders/verify/route.ts"),
      "utf8"
    );

    // D2: Forgot password uses configured URL (never Host header), equalizes timing, counts only real sends
    assert.ok(forgotSrc.includes("NEXT_PUBLIC_APP_URL"));
    assert.ok(!forgotSrc.includes("req.headers.get(\"host\")"));
    assert.ok(forgotSrc.includes("equalizeTiming"));
    assert.ok(forgotSrc.includes("recordPasswordResetEmailSent"));
    assert.ok(forgotSrc.includes("NEUTRAL_FORGOT_MESSAGE"));

    // D2 & D4: Reset & Verify GET endpoints/pages do NOT consume tokens without POST submit
    assert.ok(!resetPageSrc.includes("useEffect"));
    assert.ok(!verifyPageSrc.includes("async function verify()"));
    assert.ok(verifyPageSrc.includes("handleConfirmToken"));
    const getHandlerBody = verifyRouteSrc.split("export async function GET")[1]?.split("export async function POST")[0] || "";
    assert.ok(getHandlerBody.length > 20 && !getHandlerBody.includes("verifyUserEmailToken"));
    assert.ok(resetRouteSrc.includes("verifyAndConsumePasswordResetToken"));

    // D4: Server-side verified-email enforcement on checkout
    assert.ok(ordersCreateSrc.includes("email_unverified"));
    assert.ok(ordersVerifySrc.includes("email_unverified"));
  });

  it("includes rollback SQL and break-glass recovery scripts for D1/D2/D3", () => {
    const migration = readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/038_account_abuse_and_mfa.sql"),
      "utf8"
    );
    const breakGlass = readFileSync(
      path.resolve(process.cwd(), "scripts/manual/admin-break-glass.ts"),
      "utf8"
    );
    const purgeScript = readFileSync(
      path.resolve(process.cwd(), "scripts/manual/purge-unverified-accounts.sql"),
      "utf8"
    );

    assert.ok(migration.includes("consume_email_quota"));
    assert.ok(migration.includes("check_rate_limit"));
    assert.ok(migration.includes("password_reset_tokens"));
    assert.ok(migration.includes("password_reset_sends"));
    assert.ok(migration.includes("mfa_verified"));
    assert.ok(migration.includes("ROLLBACK"));

    assert.ok(breakGlass.includes("admin_backup_codes"));
    assert.ok(purgeScript.includes("email_confirmed_at IS NULL"));
  });

  it("enforces password-first ordering on admin login and D2/D4 kill switches", () => {
    const adminLoginSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/auth/admin/login/route.ts"),
      "utf8"
    );
    const adminVerifySrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/auth/admin/verify-otp/route.ts"),
      "utf8"
    );
    const signupSrc = readFileSync(
      path.resolve(process.cwd(), "src/app/api/auth/signup/route.ts"),
      "utf8"
    );

    const postHandler = adminLoginSrc.split("export async function POST")[1] || "";
    const signInPos = postHandler.indexOf("signInWithPassword");
    const otpPos = postHandler.indexOf("issueAdminOtp(");
    assert.ok(signInPos > 0 && otpPos > signInPos, "Admin login must verify password BEFORE creating OTP");
    assert.ok(postHandler.includes("createAdminSession(userId, clientIp, userAgent, false)"));
    assert.match(adminVerifySrc, /createAdminSession\([\s\S]*?true\s*\)/);
    assert.ok(signupSrc.includes("SIGNUP_LIMITS_ON"));
  });
});
