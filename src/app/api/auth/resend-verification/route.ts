import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resendVerificationSchema } from "@/lib/validators/auth";
import {
  findAuthUserByEmail,
  issueUserVerificationToken,
  recordAuthEvent,
} from "@/lib/auth-service";
import { sendVerificationEmail, getEmailQuotaStatus } from "@/lib/email";
import { checkDistributedRateLimit, extractTrustedClientIp } from "@/lib/distributed-rate-limit";
import { checkInvisibleBotFilters, normalizeEmailAddress } from "@/lib/abuse-protection";

export const dynamic = "force-dynamic";

const COOLDOWN_SECONDS = 60;

function resolvePublicAppUrl(req: NextRequest): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL;
  if (configured && configured.startsWith("http")) {
    return configured.replace(/\/$/, "");
  }
  return req.nextUrl.origin;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parseResult = resendVerificationSchema.safeParse(body);

    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Please provide a valid email address" },
        { status: 400 }
      );
    }

    const { email, website, form_token } = parseResult.data;
    const normalizedEmail = normalizeEmailAddress(email);
    const clientIp = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || null;

    const bot = checkInvisibleBotFilters({ honeypot: website, formToken: form_token, userAgent });
    if (!bot.ok) {
      return NextResponse.json(
        {
          success: true,
          cooldownSeconds: COOLDOWN_SECONDS,
          message:
            "If your account is registered and pending verification, a confirmation link has been sent to your inbox.",
        },
        { status: 200 }
      );
    }

    const quota = await getEmailQuotaStatus();
    const ipRl = await checkDistributedRateLimit({
      key: `resend_verify:ip:${clientIp}`,
      limit: Math.max(2, Math.floor(5 * quota.tightenFactor)),
      windowSeconds: 3600,
    });
    if (!ipRl.allowed) {
      return NextResponse.json(
        { error: "Too many verification resend attempts. Please wait before trying again." },
        { status: 429 }
      );
    }

    const adminSupabase = createAdminClient();
    const appUrl = resolvePublicAppUrl(req);

    const user = await findAuthUserByEmail(adminSupabase, normalizedEmail);

    if (
      user &&
      (!user.email_confirmed_at || user.user_metadata?.email_verified === false)
    ) {
      const outcome = await issueUserVerificationToken(
        user.id,
        normalizedEmail,
        COOLDOWN_SECONDS
      );

      if (outcome.issued && outcome.rawToken) {
        const verifyUrl = `${appUrl}/verify-email?token=${outcome.rawToken}`;
        const name = (user.user_metadata?.full_name as string) || "வாசகரே";

        const mailResult = await sendVerificationEmail({
          to: normalizedEmail,
          name,
          verifyUrl,
        });

        await recordAuthEvent({
          userId: user.id,
          email: normalizedEmail,
          eventType: "user_verification_email_resent",
          ipAddress: clientIp,
          userAgent,
          metadata: { email_sent: mailResult.success },
        });
      }
    }

    // Zero enumeration: return uniform neutral 200 regardless of account existence, state, or per-user cooldown
    return NextResponse.json(
      {
        success: true,
        cooldownSeconds: COOLDOWN_SECONDS,
        message:
          "If your account is registered and pending verification, a confirmation link has been sent to your inbox.",
      },
      { status: 200 }
    );
  } catch (_errorRaw: unknown) {
    const error = (_errorRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("API /api/auth/resend-verification exception:", error?.message);
    return NextResponse.json(
      { error: "Failed to process verification email request" },
      { status: 500 }
    );
  }
}
