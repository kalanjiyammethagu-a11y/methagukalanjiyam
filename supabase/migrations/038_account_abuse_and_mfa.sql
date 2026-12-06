-- ============================================================================
-- MIGRATION 038: Serverless Rate Limiting, Email Quota Guard, Password Reset,
-- Admin MFA Session Flag & Auth Audit Retention
-- Do NOT execute automatically against production; apply on STAGING first.
-- ============================================================================

-- 1. Serverless-Safe DB Rate Limiter (Fixed/Sliding Window Atomic Counter)
CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  bucket_key    TEXT PRIMARY KEY,
  hits          INTEGER NOT NULL DEFAULT 1,
  window_start  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_expires
  ON public.rate_limit_buckets (expires_at);

ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_key            TEXT,
  p_limit          INTEGER,
  p_window_seconds INTEGER
)
RETURNS TABLE(allowed BOOLEAN, remaining INTEGER, retry_after_seconds INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now   TIMESTAMPTZ := now();
  v_hits  INTEGER;
  v_exp   TIMESTAMPTZ;
BEGIN
  DELETE FROM public.rate_limit_buckets
  WHERE bucket_key = p_key AND expires_at <= v_now;

  INSERT INTO public.rate_limit_buckets (bucket_key, hits, window_start, expires_at)
  VALUES (p_key, 1, v_now, v_now + (p_window_seconds || ' seconds')::INTERVAL)
  ON CONFLICT (bucket_key) DO UPDATE
  SET hits = public.rate_limit_buckets.hits + 1
  RETURNING public.rate_limit_buckets.hits, public.rate_limit_buckets.expires_at
  INTO v_hits, v_exp;

  IF v_hits > p_limit THEN
    RETURN QUERY SELECT
      FALSE,
      0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_exp - v_now)))::INTEGER);
  ELSE
    RETURN QUERY SELECT
      TRUE,
      GREATEST(0, p_limit - v_hits),
      0;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

-- 2. Resend Free-Tier Global Quota Counters (Daily 100 UTC / Monthly 3,000 + CRITICAL Reserve)
CREATE TABLE IF NOT EXISTS public.email_usage_counters (
  period_type    TEXT NOT NULL CHECK (period_type IN ('daily', 'monthly')),
  period_key     TEXT NOT NULL,
  sent_count     INTEGER NOT NULL DEFAULT 0,
  critical_count INTEGER NOT NULL DEFAULT 0,
  normal_count   INTEGER NOT NULL DEFAULT 0,
  low_count      INTEGER NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (period_type, period_key)
);

ALTER TABLE public.email_usage_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_email_quota(
  p_day_key          TEXT,
  p_month_key        TEXT,
  p_priority         TEXT,
  p_daily_cap        INTEGER DEFAULT 100,
  p_monthly_cap      INTEGER DEFAULT 3000,
  p_critical_reserve INTEGER DEFAULT 15
)
RETURNS TABLE(allowed BOOLEAN, reason TEXT, daily_used INTEGER, monthly_used INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_daily   INTEGER;
  v_monthly INTEGER;
  v_effective_daily_cap INTEGER;
  v_effective_monthly_cap INTEGER;
BEGIN
  INSERT INTO public.email_usage_counters (period_type, period_key)
  VALUES ('daily', p_day_key), ('monthly', p_month_key)
  ON CONFLICT (period_type, period_key) DO NOTHING;

  SELECT sent_count INTO v_daily
  FROM public.email_usage_counters
  WHERE period_type = 'daily' AND period_key = p_day_key
  FOR UPDATE;

  SELECT sent_count INTO v_monthly
  FROM public.email_usage_counters
  WHERE period_type = 'monthly' AND period_key = p_month_key
  FOR UPDATE;

  IF p_priority = 'CRITICAL' THEN
    -- CRITICAL (Admin 2FA, Order Confirmation, Refund) always attempted up to hard provider limits
    v_effective_daily_cap := p_daily_cap;
    v_effective_monthly_cap := p_monthly_cap;
  ELSIF p_priority = 'LOW' THEN
    v_effective_daily_cap := GREATEST(0, FLOOR((p_daily_cap - p_critical_reserve) * 0.85)::INTEGER);
    v_effective_monthly_cap := GREATEST(0, FLOOR((p_monthly_cap - p_critical_reserve * 10) * 0.85)::INTEGER);
  ELSE
    -- NORMAL (Password reset, Signup verification) respects reserved buffer for CRITICAL
    v_effective_daily_cap := GREATEST(0, p_daily_cap - p_critical_reserve);
    v_effective_monthly_cap := GREATEST(0, p_monthly_cap - p_critical_reserve * 10);
  END IF;

  IF v_daily >= v_effective_daily_cap OR v_monthly >= v_effective_monthly_cap THEN
    RETURN QUERY SELECT FALSE, CASE WHEN p_priority = 'CRITICAL' THEN 'hard_cap_reached'::TEXT ELSE 'quota_exhausted'::TEXT END, v_daily, v_monthly;
    RETURN;
  END IF;

  UPDATE public.email_usage_counters
  SET
    sent_count = sent_count + 1,
    critical_count = critical_count + CASE WHEN p_priority = 'CRITICAL' THEN 1 ELSE 0 END,
    normal_count = normal_count + CASE WHEN p_priority = 'NORMAL' THEN 1 ELSE 0 END,
    low_count = low_count + CASE WHEN p_priority = 'LOW' THEN 1 ELSE 0 END,
    updated_at = now()
  WHERE period_type IN ('daily', 'monthly')
    AND period_key IN (p_day_key, p_month_key);

  RETURN QUERY SELECT TRUE, 'ok'::TEXT, v_daily + 1, v_monthly + 1;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.consume_email_quota(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_email_quota(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER) TO service_role;

-- 3. Password Reset Tokens (>=128-bit hashed token, 30-min expiry, single-use, user+purpose bound)
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email        TEXT NOT NULL,
  hashed_token TEXT NOT NULL UNIQUE,
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_created
  ON public.password_reset_tokens (user_id, created_at DESC);

ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;

-- 4. Password Reset Sent Ledger (3 per rolling 7 days per user; counts ONLY emails actually sent)
CREATE TABLE IF NOT EXISTS public.password_reset_sends (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  reset_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
  cleared_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_password_reset_sends_user_sent
  ON public.password_reset_sends (user_id, sent_at DESC)
  WHERE cleared_at IS NULL;

ALTER TABLE public.password_reset_sends ENABLE ROW LEVEL SECURITY;

-- 5. Admin Sessions MFA Verified Flag (supports staged rollout via ADMIN_MFA_REQUIRED)
ALTER TABLE public.admin_sessions
  ADD COLUMN IF NOT EXISTS mfa_verified BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================================================
-- ROLLBACK (if needed)
-- ============================================================================
-- DROP FUNCTION IF EXISTS public.consume_email_quota(TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER);
-- DROP FUNCTION IF EXISTS public.check_rate_limit(TEXT, INTEGER, INTEGER);
-- DROP TABLE IF EXISTS public.password_reset_sends;
-- DROP TABLE IF EXISTS public.password_reset_tokens;
-- DROP TABLE IF EXISTS public.email_usage_counters;
-- DROP TABLE IF EXISTS public.rate_limit_buckets;
-- ALTER TABLE public.admin_sessions DROP COLUMN IF EXISTS mfa_verified;
