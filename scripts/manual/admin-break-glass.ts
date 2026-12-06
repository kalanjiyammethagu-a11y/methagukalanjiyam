/**
 * Offline Break-Glass Recovery Script for Admin 2FA
 *
 * Run locally ONLY when an authorized maintainer has Supabase service-role access
 * and Resend email OTP delivery is blocked or exhausted. Generates 8 fresh single-use
 * backup recovery codes, stores ONLY SHA-256 hashes in `admin_backup_codes`,
 * and prints the plaintext codes once to stdout.
 *
 * Usage:
 *   npx tsx scripts/manual/admin-break-glass.ts <admin-email>
 */

import * as crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

function generateReadableBackupCode(): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.randomBytes(8);
  let raw = "";
  for (let i = 0; i < 8; i++) {
    raw += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

async function main() {
  const emailArg = (process.argv[2] || "").trim().toLowerCase();
  if (!emailArg || !emailArg.includes("@")) {
    console.error("Usage: npx tsx scripts/manual/admin-break-glass.ts <admin-email>");
    process.exit(1);
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.");
    process.exit(1);
  }

  const supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userIdData, error: lookupErr } = await supabase.rpc(
    "lookup_auth_user_by_email",
    { target_email: emailArg }
  );

  let adminUserId: string | null = null;
  if (!lookupErr && Array.isArray(userIdData) && userIdData[0]?.id) {
    adminUserId = userIdData[0].id as string;
  }

  if (!adminUserId) {
    console.error(`Admin user not found for email: ${emailArg}`);
    process.exit(1);
  }

  const plainCodes = Array.from({ length: 8 }, () => generateReadableBackupCode());
  const rows = plainCodes.map((code) => ({
    user_id: adminUserId,
    code_hash: crypto.createHash("sha256").update(code.replace(/-/g, "").toUpperCase()).digest("hex"),
  }));

  await supabase.from("admin_backup_codes").delete().eq("user_id", adminUserId).is("used_at", null);
  const { error: insertErr } = await supabase.from("admin_backup_codes").insert(rows);

  if (insertErr) {
    console.error("Failed to insert break-glass backup codes:", insertErr.message);
    process.exit(1);
  }

  console.log("Generated 8 single-use break-glass backup codes (printed ONCE):");
  for (const code of plainCodes) {
    console.log(`  ${code}`);
  }
}

main().catch((err) => {
  console.error("Break-glass script error:", err?.message || err);
  process.exit(1);
});
