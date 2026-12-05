import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { Database } from "@/types/database";

function getEdgeAuthSecret(): string | null {
  if (process.env.NODE_ENV === "production") {
    return process.env.AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || null;
  }
  return (
    process.env.AUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.RAZORPAY_KEY_SECRET ||
    null
  );
}

async function hmacSha256HexEdge(value: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function verifyEdgeToken(signedToken: string): Promise<string | null> {
  const parts = signedToken.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [payload, signature] = parts;
  const secret = getEdgeAuthSecret();
  if (!secret) return null;

  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigBytes = new Uint8Array(
      signature.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || []
    );
    const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payload));
    return valid ? payload : null;
  } catch {
    return null;
  }
}

async function verifyAdminSessionEdgeDb(
  payload: string,
  supabaseUrl: string,
  serviceRoleKey: string
): Promise<boolean> {
  const [userId, rawToken] = payload.split(":");
  if (!userId || !rawToken) return false;

  try {
    const secret = getEdgeAuthSecret();
    if (!secret) return false;
    const tokenHash = await hmacSha256HexEdge(rawToken, secret);
    const endpoint =
      `${supabaseUrl.replace(/\/$/, "")}/rest/v1/admin_sessions` +
      `?select=id,expires_at,revoked_at,last_active_at` +
      `&session_token_hash=eq.${encodeURIComponent(tokenHash)}` +
      `&user_id=eq.${encodeURIComponent(userId)}` +
      `&revoked_at=is.null&limit=1`;

    const res = await fetch(endpoint, {
      method: "GET",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) return false;
    const rows = (await res.json()) as Array<{
      id?: string;
      expires_at?: string;
      revoked_at?: string | null;
      last_active_at?: string;
    }>;
    if (!Array.isArray(rows) || rows.length === 0) return false;

    const session = rows[0]!;
    if (session.revoked_at) return false;

    const now = Date.now();
    if (!session.expires_at || new Date(session.expires_at).getTime() < now) return false;
    if (!session.last_active_at || now - new Date(session.last_active_at).getTime() > 2 * 60 * 60 * 1000) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

async function enforceAdminRouteGuard(
  request: NextRequest,
  supabaseUrl?: string
): Promise<NextResponse | null> {
  const pathname = request.nextUrl.pathname;
  if (!pathname.startsWith("/admin") || pathname === "/admin/login") {
    return null;
  }

  const adminSessionToken = request.cookies.get("mk_admin_session")?.value;
  if (!adminSessionToken) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    return NextResponse.redirect(url);
  }

  const verifiedPayload = await verifyEdgeToken(adminSessionToken);
  if (!verifiedPayload) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    const redirectRes = NextResponse.redirect(url);
    redirectRes.cookies.set("mk_admin_session", "", { path: "/", maxAge: 0 });
    return redirectRes;
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    supabaseUrl &&
    !supabaseUrl.includes("placeholder") &&
    serviceRoleKey &&
    !serviceRoleKey.includes("placeholder")
  ) {
    const activeInDb = await verifyAdminSessionEdgeDb(
      verifiedPayload,
      supabaseUrl,
      serviceRoleKey
    );
    if (!activeInDb) {
      const url = request.nextUrl.clone();
      url.pathname = "/admin/login";
      const redirectRes = NextResponse.redirect(url);
      redirectRes.cookies.set("mk_admin_session", "", { path: "/", maxAge: 0 });
      return redirectRes;
    }
  }

  return null;
}

export async function updateSession(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Enforce strict /admin route gate BEFORE any Supabase placeholder bypass
  const adminRedirect = await enforceAdminRouteGuard(request, supabaseUrl);
  if (adminRedirect) {
    return adminRedirect;
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  if (!supabaseUrl || !supabaseAnonKey || supabaseUrl.includes("placeholder")) {
    // If Supabase credentials are missing or placeholder, proceed without public session refresh
    return supabaseResponse;
  }

  const supabase = createServerClient(
    supabaseUrl,
    supabaseAnonKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(
          cookiesToSet: Array<{
            name: string;
            value: string;
            options?: Parameters<typeof supabaseResponse.cookies.set>[2];
          }>
        ) {
          const isProduction = process.env.NODE_ENV === "production";
          const isHttps =
            request.headers.get("x-forwarded-proto") === "https" ||
            request.nextUrl.protocol === "https:";
          const isSecure = isProduction || isHttps;

          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, {
              ...options,
              path: options?.path || "/",
              sameSite: (options?.sameSite as "lax" | "strict" | "none" | boolean) || "lax",
              httpOnly: options?.httpOnly ?? true,
              secure: isSecure,
            })
          );
        },
      },
    }
  );

  // Refresh session if expired - required for Server Components
  await supabase.auth.getUser();

  // /account is publicly accessible to all readers (saved wishlist, delivery address, settings, and orders).
  // Authentication is handled progressively within the account page.

  return supabaseResponse;
}
