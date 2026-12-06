import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateUnverifiedEmailSchema } from "@/lib/validators/auth";
import {
  findAuthUserByEmail,
  issueUserVerificationToken,
  recordAuthEvent,
} from "@/lib/auth-service";
import { sendVerificationEmail } from "@/lib/email";
import { checkDistributedRateLimit, extractTrustedClientIp } from "@/lib/distributed-rate-limit";
import {
  checkInvisibleBotFilters,
  isDisposableEmailDomain,
  normalizeEmailAddress,
} from "@/lib/abuse-protection";

export const dynamic = "force-dynamic";

function getConfiguredAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL || "https://methagukalanjiyam.in";
  return raw.replace(/\/$/, "");
}

export async function POST(req: NextRequest) {
  try {
    const clientIp = extractTrustedClientIp(req);
    const rl = await checkDistributedRateLimit({
      key: `update_unverified_email:ip:${clientIp}`,
      limit: 5,
      windowSeconds: 3600,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many email update attempts. Please try again later." },
        { status: 429 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = updateUnverifiedEmailSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request" },
        { status: 400 }
      );
    }

    const bot = checkInvisibleBotFilters({
      honeypot: parsed.data.website,
      formToken: parsed.data.form_token,
      userAgent: req.headers.get("user-agent"),
    });
    if (!bot.ok) {
      return NextResponse.json({ error: "Request blocked" }, { status: 400 });
    }

    const currentEmail = normalizeEmailAddress(parsed.data.email);
    const newEmail = normalizeEmailAddress(parsed.data.new_email);
    if (isDisposableEmailDomain(newEmail)) {
      return NextResponse.json(
        { error: "Please use a permanent, non-disposable email address." },
        { status: 400 }
      );
    }

    // Verify credentials first so strangers cannot hijack an unverified account
    const authClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { data: authData, error: authErr } = await authClient.auth.signInWithPassword({
      email: currentEmail,
      password: parsed.data.password,
    });
    if (authErr || !authData.user) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const isAlreadyVerified =
      Boolean(authData.user.email_confirmed_at) &&
      authData.user.user_metadata?.email_verified !== false;
    if (isAlreadyVerified) {
      return NextResponse.json(
        { error: "Account is already verified. Sign in normally to manage settings." },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const existingTarget = await findAuthUserByEmail(adminSupabase, newEmail);
    if (existingTarget) {
      // Verified owner always wins; do not overwrite verified account
      return NextResponse.json(
        { error: "That email address is not available. Please try a different email." },
        { status: 409 }
      );
    }

    const { error: updErr } = await adminSupabase.auth.admin.updateUserById(authData.user.id, {
      email: newEmail,
      email_confirm: false,
      user_metadata: {
        ...(authData.user.user_metadata || {}),
        email_verified: false,
      },
    });
    if (updErr) {
      return NextResponse.json({ error: "Could not update email address." }, { status: 500 });
    }

    const outcome = await issueUserVerificationToken(authData.user.id, newEmail, 60, 3);
    if (outcome.issued && outcome.rawToken) {
      const verifyUrl = `${getConfiguredAppUrl()}/verify-email?token=${outcome.rawToken}`;
      await sendVerificationEmail({
        to: newEmail,
        name: (authData.user.user_metadata?.full_name as string) || "வாசகரே",
        verifyUrl,
      });
    }

    await recordAuthEvent({
      userId: authData.user.id,
      email: newEmail,
      eventType: "user_unverified_email_updated",
      ipAddress: clientIp,
      userAgent: req.headers.get("user-agent"),
    });

    return NextResponse.json(
      {
        success: true,
        message: "Verification link sent to your updated email address.",
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/auth/update-unverified-email error:", (err as { message?: string })?.message);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
