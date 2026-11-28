import crypto from "node:crypto";

/**
 * Generates an unguessable 128-bit hex capability token for customer order tracking links.
 */
export function generateOrderTrackingToken(): string {
  return crypto.randomBytes(16).toString("hex");
}

/**
 * Constant-time capability token comparison to protect customer order receipts.
 */
export function isValidOrderTrackingToken(
  providedToken: string | null | undefined,
  storedToken: string | null | undefined
): boolean {
  const provided = typeof providedToken === "string" ? providedToken.trim() : "";
  const stored = typeof storedToken === "string" ? storedToken.trim() : "";
  if (provided.length < 16 || stored.length < 16 || provided.length !== stored.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(stored, "utf8"), Buffer.from(provided, "utf8"));
  } catch {
    return false;
  }
}
