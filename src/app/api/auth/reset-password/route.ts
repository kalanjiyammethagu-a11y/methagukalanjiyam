import { NextRequest, NextResponse } from "next/server";
import { resetPasswordSchema } from "@/lib/validators/auth";
import { verifyAndConsumePasswordResetToken } from "@/lib/auth-service";
import { checkDistributedRateLimit, extractTrustedClientIp } from "@/lib/distributed-rate-limit";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const clientIp = extractTrustedClientIp(req);
    const rl = await checkDistributedRateLimit({
      key: `reset_pwd:ip:${clientIp}`,
      limit: 10,
      windowSeconds: 3600,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many reset attempts. Please try again later." },
        { status: 429 }
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 });
    }

    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid password reset data",
        },
        { status: 400 }
      );
    }

    const result = await verifyAndConsumePasswordResetToken({
      rawToken: parsed.data.token,
      newPassword: parsed.data.password,
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Invalid or expired reset link" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Password updated successfully. All active sessions have been signed out; please sign in.",
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("POST /api/auth/reset-password error:", (err as { message?: string })?.message);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
