-- Manual Cleanup Script: Purge stale unverified accounts older than 14 days
-- Do NOT execute automatically against production. Run SELECT first to inspect.

-- 1. Preview unverified users older than 14 days who have zero orders
SELECT id, email, created_at
FROM auth.users u
WHERE u.email_confirmed_at IS NULL
  AND u.created_at < (now() - INTERVAL '14 days')
  AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.user_id = u.id);

-- 2. Delete expired rate-limit buckets older than 2 days (safe housekeeping)
DELETE FROM public.rate_limit_buckets
WHERE expires_at < (now() - INTERVAL '2 days');

-- 3. Purge stale unverified accounts (uncomment only after inspecting step 1)
-- DELETE FROM auth.users u
-- WHERE u.email_confirmed_at IS NULL
--   AND u.created_at < (now() - INTERVAL '14 days')
--   AND NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.user_id = u.id);
