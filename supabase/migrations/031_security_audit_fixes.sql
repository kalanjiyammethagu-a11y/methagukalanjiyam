-- ============================================================================
-- MIGRATION 031: Security Audit Remediation
-- 1. Atomic Admin OTP attempt increment RPC (prevents concurrent attempt-limit bypass)
-- 2. Enforce security_invoker = true on public.blogs_compat_view
-- ============================================================================

CREATE OR REPLACE FUNCTION public.increment_admin_otp_attempts(p_challenge_id UUID)
RETURNS TABLE (
  attempts INT,
  max_attempts INT,
  locked BOOLEAN
) AS $$
DECLARE
  v_attempts INT;
  v_max INT;
BEGIN
  UPDATE public.admin_otp_challenges
  SET attempts = admin_otp_challenges.attempts + 1
  WHERE id = p_challenge_id
    AND consumed_at IS NULL
    AND admin_otp_challenges.attempts < admin_otp_challenges.max_attempts
  RETURNING admin_otp_challenges.attempts, admin_otp_challenges.max_attempts
  INTO v_attempts, v_max;

  IF NOT FOUND THEN
    SELECT c.attempts, c.max_attempts
    INTO v_attempts, v_max
    FROM public.admin_otp_challenges c
    WHERE c.id = p_challenge_id;

    RETURN QUERY SELECT COALESCE(v_attempts, 0), COALESCE(v_max, 5), true;
    RETURN;
  END IF;

  RETURN QUERY SELECT v_attempts, v_max, (v_attempts >= v_max);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION public.increment_admin_otp_attempts(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_admin_otp_attempts(UUID) TO service_role;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_views WHERE schemaname = 'public' AND viewname = 'blogs_compat_view'
  ) THEN
    EXECUTE 'ALTER VIEW public.blogs_compat_view SET (security_invoker = true);';
  END IF;
END $$;
