# Admin 2FA Break-Glass & Staged Rollout Runbook

## 1. Staged MFA Rollout (`ADMIN_MFA_REQUIRED`)
1. Apply migration `supabase/migrations/038_account_abuse_and_mfa.sql` manually via Supabase SQL Editor (adds `admin_sessions.mfa_verified`).
2. Keep `ADMIN_2FA_ENABLED=true` and `ADMIN_MFA_REQUIRED=false` briefly only while rotating active admin sessions, or sign in once with Email OTP / Backup Code first.
3. Verify at least 8 backup recovery codes exist in `/admin/settings` (`Admin 2FA Backup Recovery Codes`).
4. Set `ADMIN_MFA_REQUIRED=true` in production hosting environment variables so `validateAdminSession()` rejects any `admin_sessions` row where `mfa_verified !== true`.

## 2. Break-Glass Recovery When Resend Is Down or Quota Exhausted
Option A (existing backup codes):
- Log in with admin password on `/admin/login`.
- On the OTP step, switch to Backup Recovery Code and enter any unused 8-character code (`XXXX-XXXX`). Each code is SHA-256 hashed in `admin_backup_codes` and single-use.

Option B (no remaining backup codes + Resend unavailable):
- From a trusted machine holding `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`:
  ```bash
  npx tsx scripts/manual/admin-break-glass.ts admin@methagukalanjiyam.in
  ```
- Copy one of the 8 printed codes and complete login without sending any email.

## 3. Google Sign-In Trade-Off (Recommended Future Option, Not Added)
Per owner instruction (stay inside free services with zero unnecessary complexity), Google Sign-In / OAuth was NOT added to the codebase:
- If enabled later via Supabase Google OAuth, verified Google accounts could bypass signup verification emails and forgot-password emails (~40-60% email volume reduction), though passwords would still exist for legacy accounts unless explicitly removed.
- Trade-off: adds external OAuth consent screen maintenance and privacy-policy review on Google Cloud Console.
