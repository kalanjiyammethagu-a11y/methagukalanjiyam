import type { NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";

export interface DistributedRateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  store: "database" | "memory_fallback";
}

export interface RateLimitRpcAdapter {
  check(key: string, limit: number, windowSeconds: number): Promise<DistributedRateLimitResult>;
}

let testAdapter: RateLimitRpcAdapter | null = null;

/**
 * Allows unit tests to inject a simulated shared DB adapter across multiple "instances".
 */
export function _setDistributedRateLimitAdapterForTests(adapter: RateLimitRpcAdapter | null): void {
  testAdapter = adapter;
}

/**
 * Extracts client IP preferring trusted edge platform headers over spoofable forwarding headers.
 */
export function extractTrustedClientIp(req: NextRequest): string {
  const reqWithIp = req as unknown as { ip?: string };
  if (reqWithIp.ip) return reqWithIp.ip;

  const cfRay = req.headers.get("cf-ray");
  const cfIp = req.headers.get("cf-connecting-ip");
  if (cfRay && cfIp) return cfIp.trim();

  const vercelFwd = req.headers.get("x-vercel-forwarded-for");
  if (vercelFwd) {
    const first = vercelFwd.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();

  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }

  return "unknown";
}

function isPlaceholderSupabase(): boolean {
  return (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder")
  );
}

/**
 * Serverless-safe distributed rate limiter backed by PostgreSQL `check_rate_limit` RPC.
 * Falls back gracefully to in-memory limiter in offline dev/tests or pre-migration DBs.
 */
export async function checkDistributedRateLimit(params: {
  key: string;
  limit: number;
  windowSeconds: number;
}): Promise<DistributedRateLimitResult> {
  const { key, limit, windowSeconds } = params;
  const effectiveLimit = Math.max(1, Math.floor(limit));

  if (testAdapter) {
    return testAdapter.check(key, effectiveLimit, windowSeconds);
  }

  if (!isPlaceholderSupabase()) {
    try {
      const adminSupabase = createAdminClient();
      const { data, error } = await adminSupabase.rpc("check_rate_limit", {
        p_key: key,
        p_limit: effectiveLimit,
        p_window_seconds: windowSeconds,
      });

      const row = Array.isArray(data) ? data[0] : data;
      if (!error && row && typeof row.allowed === "boolean") {
        return {
          allowed: row.allowed,
          remaining: Number(row.remaining ?? 0),
          retryAfterSeconds: Number(row.retry_after_seconds ?? 0),
          store: "database",
        };
      }
    } catch {
      // Fallback cleanly when migration 038 is not yet applied or DB is unreachable
    }
  }

  const mem = rateLimit(`dist_fb:${key}`, effectiveLimit, windowSeconds * 1000);
  return {
    allowed: mem.success,
    remaining: mem.remaining,
    retryAfterSeconds: mem.success ? 0 : Math.max(1, Math.ceil((mem.reset - Date.now()) / 1000)),
    store: "memory_fallback",
  };
}
