import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import { verifyUserEmailToken } from "@/lib/auth-service";
import { checkDistributedRateLimit, extractTrustedClientIp } from "@/lib/distributed-rate-limit";

export const dynamic = "force-dynamic";

/**
 * Scanner-safe GET handler: NEVER consumes single-use verification tokens on GET.
 * Redirects browser to the /verify-email confirmation page which completes via POST.
 */
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token");
  const url = req.nextUrl.clone();
  url.pathname = "/verify-email";

  if (!token) {
    url.searchParams.set("status", "error");
    url.searchParams.set("message", "Missing confirmation token.");
    return NextResponse.redirect(url);
  }

  url.searchParams.set("token", token);
  return NextResponse.redirect(url);
}

export async function POST(req: NextRequest) {
  try {
    const clientIp = extractTrustedClientIp(req);
    const rl = await checkDistributedRateLimit({
      key: `verify_email:ip:${clientIp}`,
      limit: 20,
      windowSeconds: 3600,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many verification attempts. Please try again later." },
        { status: 429 }
      );
    }

    const body = await req.json();
    const token = body.token;

    if (!token) {
      return NextResponse.json({ error: "Verification token is required" }, { status: 400 });
    }

    const result = await verifyUserEmailToken(token);

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Invalid or expired token" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Email address verified successfully. You may now sign in.",
      },
      { status: 200 }
    );
  } catch (_errorRaw: unknown) {
    const error = (_errorRaw ?? {}) as { message?: string };
    return apiErrorResponse("/api/auth/verify-email", error, 500);
  }
}
