# Local & Staging Test Environment Setup

This guide explains how to spin up an isolated local or staging Supabase database for full QA, `EXPLAIN` query plans, 1,000-row seeding, and two-identity IDOR testing without touching production.

## Option A: Local Supabase CLI (requires Docker Desktop)
1. Install Docker Desktop and start the daemon.
2. From the repo root, initialize and start local Supabase:
   ```bash
   supabase start
   ```
3. Apply all migrations `001`–`036` from a clean database:
   ```bash
   supabase db reset
   ```
4. Copy the local `API URL`, `anon key`, and `service_role key` printed by `supabase status` into `.env.local`:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<local-anon-key>
   SUPABASE_SERVICE_ROLE_KEY=<local-service-role-key>
   ADMIN_2FA_ENABLED=false
   ALLOW_MOCK_CHECKOUT=true
   ```

## Option B: Separate Staging Supabase Project
1. Create a dedicated staging project in the Supabase Dashboard.
2. Link and push migrations `001`–`036`:
   ```bash
   supabase link --project-ref <staging-project-ref>
   supabase db push
   ```
3. Point `.env.local` to the staging project's URL and keys.

## Seeding & Verification Scripts
Once `.env.local` points to your local/staging instance:
1. Seed 1,000+ rows, 2 normal users, and 1 admin:
   ```bash
   node scripts/manual/seed-staging-1000.mjs
   ```
2. Run the two-user IDOR verification suite against `http://127.0.0.1:3000`:
   ```bash
   node scripts/manual/test-idor-two-users.mjs
   ```
3. Run Lighthouse and `axe-core` locally:
   ```bash
   npx @axe-core/cli http://127.0.0.1:3000 http://127.0.0.1:3000/books http://127.0.0.1:3000/cart
   npx lighthouse http://127.0.0.1:3000 --only-categories=performance,accessibility --output=json
   ```
