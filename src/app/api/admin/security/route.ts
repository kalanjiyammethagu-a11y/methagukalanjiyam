import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  adminClearPasswordResetCounter,
  findAuthUserByEmail,
  issuePasswordResetToken,
  recordAuthEvent,
  requireAdmin,
} from "@/lib/auth-service";
import { getEmailQuotaStatus, sendPasswordResetEmail } from "@/lib/email";
import { normalizeEmailAddress } from "@/lib/abuse-protection";
import { extractTrustedClientIp } from "@/lib/distributed-rate-limit";

export const dynamic = "force-dynamic";

const adminRecoverySchema = z.object({
  action: z.enum(["clear_reset_counter", "send_admin_reset_link"]),
  email: z.string().trim().email("Valid user email is required"),
});

function getConfiguredAppUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "https://methagukalanjiyam.in";
  return raw.replace(/\/$/, "");
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error || "Unauthorized" },
      { status: auth.status }
    );
  }

  try {
    const quota = await getEmailQuotaStatus();
    const adminSupabase = createAdminClient();

    const { data: events, error: evtErr } = await adminSupabase
      .from("auth_events")
      .select("id, event_type, email, ip_address, created_at")
      .order("created_at", { ascending: false })
      .limit(20);

    return NextResponse.json(
      {
        quota,
        events: evtErr ? [] : events || [],
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("GET /api/admin/security error:", (err as { message?: string })?.message);
    return NextResponse.json(
      { error: "Failed to load security telemetry" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) {
    return NextResponse.json(
      { error: auth.error || "Unauthorized" },
      { status: auth.status }
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = adminRecoverySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request payload" },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const targetEmail = normalizeEmailAddress(parsed.data.email);
    const user = await findAuthUserByEmail(adminSupabase, targetEmail);
    if (!user) {
      return NextResponse.json(
        { error: "No user account found for that email address." },
        { status: 404 }
      );
    }

    const adminIp = extractTrustedClientIp(req);
    const adminUa = req.headers.get("user-agent") || undefined;

    if (parsed.data.action === "clear_reset_counter") {
      const clearedCount = await adminClearPasswordResetCounter(user.id);
      await recordAuthEvent({
        userId: user.id,
        email: targetEmail,
        eventType: "admin_clear_reset_counter",
        ipAddress: adminIp,
        userAgent: adminUa,
        metadata: { actorAdminId: auth.userId, clearedCount },
      });

      return NextResponse.json(
        {
          success: true,
          message: `Cleared ${clearedCount} weekly reset record(s) for ${targetEmail}.`,
          clearedCount,
        },
        { status: 200 }
      );
    }

    // action === "send_admin_reset_link": bypasses the self-service 3/week cap for customer recovery
    const { rawToken, expiresInMinutes } = await issuePasswordResetToken(
      user.id,
      targetEmail
    );
    const resetUrl = `${getConfiguredAppUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;

    const mailRes = await sendPasswordResetEmail({
      to: targetEmail,
      resetUrl,
      expiresInMinutes,
      priority: "CRITICAL",
    });

    if (!mailRes.success) {
      return NextResponse.json(
        { error: mailRes.error || "Failed to dispatch reset email via Resend." },
        { status: 502 }
      );
    }

    await recordAuthEvent({
      userId: user.id,
      email: targetEmail,
      eventType: "admin_assisted_reset_sent",
      ipAddress: adminIp,
      userAgent: adminUa,
      metadata: { actorAdminId: auth.userId },
    });

    return NextResponse.json(
      {
        success: true,
        message: `Admin-assisted reset link sent to ${targetEmail} (valid ${expiresInMinutes} min).`,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/admin/security error:", (err as { message?: string })?.message);
    return NextResponse.json(
      { error: "Failed to execute security action" },
      { status: 500 }
    );
  }
}
