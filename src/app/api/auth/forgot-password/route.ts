import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { forgotPasswordSchema } from "@/lib/validators/auth";
import {
  checkPasswordResetEligibility,
  findAuthUserByEmail,
  issuePasswordResetToken,
  recordAuthEvent,
  recordPasswordResetEmailSent,
} from "@/lib/auth-service";
import { getEmailQuotaStatus, sendPasswordResetEmail } from "@/lib/email";
import { checkDistributedRateLimit, extractTrustedClientIp } from "@/lib/distributed-rate-limit";
import {
  canonicalMailboxKey,
  checkInvisibleBotFilters,
  normalizeEmailAddress,
} from "@/lib/abuse-protection";

export const dynamic = "force-dynamic";

const NEUTRAL_FORGOT_MESSAGE =
  "If an eligible account exists for that email address, a password reset link has been sent (valid for 30 minutes).";

async function equalizeTiming(startTime: number, minMs = 450) {
  const elapsed = Date.now() - startTime;
  if (elapsed < minMs) {
    await new Promise((r) => setTimeout(r, minMs - elapsed));
  }
}

function getConfiguredAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://methagukalanjiyam.in";
  return raw.replace(/\/$/, "");
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      await equalizeTiming(startTime);
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const parsed = forgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      await equalizeTiming(startTime);
      return NextResponse.json({ error: "Please enter a valid email address" }, { status: 400 });
    }

    const botCheck = checkInvisibleBotFilters({
      honeypot: parsed.data.website,
      formToken: parsed.data.form_token,
      userAgent: req.headers.get("user-agent"),
    });
    if (!botCheck.ok) {
      await equalizeTiming(startTime);
      return NextResponse.json(
        { success: true, message: NEUTRAL_FORGOT_MESSAGE },
        { status: 200 }
      );
    }

    const clientIp = extractTrustedClientIp(req);
    const quota = await getEmailQuotaStatus();
    const ipHourlyLimit = Math.max(
      2,
      Math.floor((Number(process.env.FORGOT_PASSWORD_IP_HOURLY_LIMIT || 10) || 10) * quota.tightenFactor)
    );

    const ipRl = await checkDistributedRateLimit({
      key: `forgot_pwd:ip:${clientIp}`,
      limit: ipHourlyLimit,
      windowSeconds: 3600,
    });
    if (!ipRl.allowed) {
      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Too many password reset requests. Please try again later." },
        { status: 429, headers: { "Retry-After": String(ipRl.retryAfterSeconds || 60) } }
      );
    }

    const globalRl = await checkDistributedRateLimit({
      key: "forgot_pwd:global:hour",
      limit: Math.max(5, Math.floor((Number(process.env.FORGOT_PASSWORD_GLOBAL_HOURLY_LIMIT || 30) || 30) * quota.tightenFactor)),
      windowSeconds: 3600,
    });
    if (!globalRl.allowed) {
      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Password reset service is temporarily busy. Please try again later." },
        { status: 429 }
      );
    }

    const normalizedEmail = normalizeEmailAddress(parsed.data.email);
    const canonEmail = canonicalMailboxKey(normalizedEmail);
    const canonRl = await checkDistributedRateLimit({
      key: `forgot_pwd:mbox:${canonEmail}`,
      limit: 5,
      windowSeconds: 3600,
    });

    if (canonRl.allowed) {
      const adminSupabase = createAdminClient();
      const user = await findAuthUserByEmail(adminSupabase, normalizedEmail);

      if (user) {
        const elig = await checkPasswordResetEligibility(user.id);
        if (elig.allowed) {
          const { rawToken, expiresInMinutes } = await issuePasswordResetToken(user.id, normalizedEmail);
          const resetUrl = `${getConfiguredAppUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;
          const mailResult = await sendPasswordResetEmail({
            to: normalizedEmail,
            resetUrl,
            expiresInMinutes,
          });

          if (mailResult.success) {
            await recordPasswordResetEmailSent(user.id, normalizedEmail, false);
          }

          await recordAuthEvent({
            userId: user.id,
            email: normalizedEmail,
            eventType: mailResult.success ? "password_reset_sent" : "password_reset_suppressed",
            ipAddress: clientIp,
            userAgent: req.headers.get("user-agent"),
            metadata: {
              sent: mailResult.success,
              skipped_reason: mailResult.skippedReason || null,
            },
          });
        } else {
          await recordAuthEvent({
            userId: user.id,
            email: normalizedEmail,
            eventType: "password_reset_rate_limited",
            ipAddress: clientIp,
            userAgent: req.headers.get("user-agent"),
            metadata: { reason: elig.reason, sent_7d: elig.sentInLast7Days },
          });
        }
      }
    }

    // Identical response, status (200), and timing whether email exists, doesn't exist, or hit cap
    await equalizeTiming(startTime);
    return NextResponse.json(
      { success: true, message: NEUTRAL_FORGOT_MESSAGE },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/auth/forgot-password error:", (err as { message?: string })?.message);
    await equalizeTiming(startTime);
    return NextResponse.json({ error: "Unable to process request" }, { status: 500 });
  }
}
