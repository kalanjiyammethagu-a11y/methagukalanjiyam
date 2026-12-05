import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";

/**
 * Logs full error details server-side via structured logger (with secret redaction)
 * and returns a sanitized generic JSON error response without leaking internal DB/ERP/stack details.
 */
export function apiErrorResponse(
  context: string,
  error: unknown,
  status = 500,
  publicMessage = "Internal server error"
): NextResponse {
  const errObj =
    error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : typeof error === "object" && error !== null
      ? (error as Record<string, unknown>)
      : { message: String(error) };

  logger.error(context, errObj);

  return NextResponse.json({ error: publicMessage }, { status });
}
