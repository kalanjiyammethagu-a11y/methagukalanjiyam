import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminLoginStep1Schema } from "@/lib/validators/auth";
import { createAdminSession, issueAdminOtp, recordAuthEvent } from "@/lib/auth-service";
import { sendAdminOtpEmail } from "@/lib/email";
import { checkDistributedRateLimit, extractTrustedClientIp } from "@/lib/distributed-rate-limit";

export const dynamic = "force-dynamic";

async function equalizeTiming(startTime: number, minMs = 450) {
  const elapsed = Date.now() - startTime;
  if (elapsed < minMs) {
    await new Promise((r) => setTimeout(r, minMs - elapsed));
  }
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();

  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parseResult = adminLoginStep1Schema.safeParse(body);
    if (!parseResult.success) {
      await equalizeTiming(startTime);
      return NextResponse.json(
        {
          error: "Invalid login data",
          details: parseResult.error.flatten(),
        },
        { status: 400 }
      );
    }

    const { email, password } = parseResult.data;
    const normalizedEmail = email.toLowerCase().trim();
    const clientIp = extractTrustedClientIp(req);
    const userAgent = req.headers.get("user-agent") || "admin-login";
    const isProduction = process.env.NODE_ENV === "production";

    const [ipRl, acctRl] = await Promise.all([
      checkDistributedRateLimit({ key: `admin_login:ip:${clientIp}`, limit: 10, windowSeconds: 900 }),
      checkDistributedRateLimit({ key: `admin_login:acct:${normalizedEmail}`, limit: 5, windowSeconds: 900 }),
    ]);
    if (!ipRl.allowed || !acctRl.allowed) {
      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Too many administrator login attempts. Please wait 15 minutes and try again." },
        { status: 429 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } = await authClient.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });

    if (authError || !authData.user) {
      await recordAuthEvent({
        email: normalizedEmail,
        eventType: "admin_login_step1_failed",
        ipAddress: clientIp,
        userAgent,
      });

      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Invalid credentials. Please verify your email and password." },
        { status: 401 }
      );
    }

    const userId = authData.user.id;
    const adminSupabase = createAdminClient();

    // Strict admin role verification (profiles.role === 'admin')
    const { data: profile, error: profileError } = await adminSupabase.from("profiles")
      .select("role")
      .eq("id", userId)
      .maybeSingle();

    const isAdmin = profile?.role === "admin";

    if (profileError || !isAdmin) {
      await recordAuthEvent({
        userId,
        email: normalizedEmail,
        eventType: "admin_login_non_admin_denied",
        ipAddress: clientIp,
        userAgent,
      });

      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Invalid credentials. Please verify your email and password." },
        { status: 401 }
      );
    }

    // When ADMIN_2FA_ENABLED is explicitly set to "false", issue a DB session flagged mfaVerified=false.
    if (process.env.ADMIN_2FA_ENABLED === "false" && process.env.ADMIN_MFA_REQUIRED !== "true") {
      const { sessionToken } = await createAdminSession(userId, clientIp, userAgent, false);

      await recordAuthEvent({
        userId,
        email: normalizedEmail,
        eventType: "admin_login_direct_success",
        ipAddress: clientIp,
        userAgent,
      });

      await equalizeTiming(startTime);

      const response = NextResponse.json(
        {
          success: true,
          step: "authenticated",
          redirect: "/admin",
          message: "Authentication confirmed. Redirecting to administration console...",
        },
        { status: 200 }
      );

      response.cookies.set("mk_admin_session", sessionToken, {
        path: "/",
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
        maxAge: 8 * 60 * 60,
      });

      response.cookies.set("mk_admin_preauth", "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        secure: isProduction,
        sameSite: "strict",
      });

      return response;
    }

    // Two-Factor Authentication via Resend Email OTP (5/hr per admin cap across login restarts).
    const otpHourlyLimit = Math.max(1, Number(process.env.ADMIN_OTP_HOURLY_LIMIT || 5) || 5);
    const otpHourlyRl = await checkDistributedRateLimit({
      key: `admin_otp_send:acct:${userId}`,
      limit: otpHourlyLimit,
      windowSeconds: 3600,
    });
    if (!otpHourlyRl.allowed) {
      await equalizeTiming(startTime);
      return NextResponse.json(
        { error: "Hourly administrator verification code limit reached. Use a backup code or wait an hour." },
        { status: 429 }
      );
    }

    const { preAuthToken, otpCode, expiresInMinutes } = await issueAdminOtp(
      userId,
      normalizedEmail
    );

    const emailResult = await sendAdminOtpEmail({
      to: normalizedEmail,
      otpCode,
      expiresInMinutes,
    });

    if (!emailResult.success) {
      console.error("Failed to dispatch Admin 2FA OTP email:", emailResult.error);
      await equalizeTiming(startTime);
      return NextResponse.json(
        {
          error:
            "Could not dispatch verification email. Please check your Resend email configuration.",
        },
        { status: 502 }
      );
    }

    await recordAuthEvent({
      userId,
      email: normalizedEmail,
      eventType: "admin_2fa_otp_issued",
      ipAddress: clientIp,
      userAgent,
      metadata: {
        simulated_email: emailResult.simulated || false,
        expires_in_minutes: expiresInMinutes,
      },
    });

    await equalizeTiming(startTime);

    // Mask email for UI without ever exposing OTP or raw preAuthToken in JSON
    const maskedEmail = normalizedEmail.replace(
      /(.{2})(.*)(?=@)/,
      (_, a, b) => a + "*".repeat(Math.max(2, b.length))
    );

    const response = NextResponse.json(
      {
        step: "otp",
        email: maskedEmail,
        expiresInMinutes,
        supportsBackupCode: true,
        message: "A 6-digit verification code has been dispatched to your administrator email via Resend.",
      },
      { status: 200 }
    );

    response.cookies.set("mk_admin_preauth", preAuthToken, {
      path: "/",
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      maxAge: expiresInMinutes * 60,
    });

    return response;
  } catch (_errorRaw: unknown) {
    const error = (_errorRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("API /api/auth/admin/login exception:", error?.message);
    await equalizeTiming(startTime);
    return NextResponse.json(
      { error: "Internal authentication error" },
      { status: 500 }
    );
  }
}
