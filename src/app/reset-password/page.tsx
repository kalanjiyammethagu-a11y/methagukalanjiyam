"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import {
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const { locale } = useLanguage();
  const isTa = locale === "ta";

  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);

  const hasMinLength = password.length >= 8;
  const hasUpperCase = /[A-Z]/.test(password);
  const hasLowerCase = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const isPasswordValid = hasMinLength && hasUpperCase && hasLowerCase && hasNumber;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    if (!token || token.length < 16) {
      setError(
        isTa
          ? "செல்லுபடியாகும் மீட்டமைப்பு இணைப்பு இல்லை. புதிய இணைப்பைக் கோரவும்."
          : "Missing or invalid reset token. Please request a new reset link."
      );
      return;
    }

    if (!isPasswordValid) {
      setError(
        isTa
          ? "கடவுச்சொல் குறைந்தது 8 எழுத்துகள் (பெரிய, சிறிய எழுத்து மற்றும் எண்) கொண்டிருக்க வேண்டும்."
          : "Password must be 8+ characters with uppercase, lowercase, and a number."
      );
      return;
    }

    if (password !== confirmPassword) {
      setError(
        isTa ? "கடவுச்சொற்கள் பொருந்தவில்லை." : "Passwords do not match."
      );
      return;
    }

    // Explicit POST only on user click (immune to GET prefetchers & mail scanners)
    setLoading(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error ||
            (isTa
              ? "மீட்டமைப்பு இணைப்பு தவறானது அல்லது காலாவதியானது."
              : "Invalid or expired password reset link.")
        );
      } else {
        setDone(true);
      }
    } catch {
      setError(
        isTa
          ? "நெட்வொர்க் பிழை. மீண்டும் முயற்சிக்கவும்."
          : "Network error. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-12 sm:px-6">
      <div className="w-full max-w-md bg-white dark:bg-[#1a1a1a] rounded-3xl border border-black/10 dark:border-white/10 p-6 sm:p-8 shadow-xl space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto h-12 w-12 rounded-full overflow-hidden border border-black/10 shadow-xs flex items-center justify-center">
            <Image
              src="/icons/favicon.png"
              alt="Methagu Kalanjiyam"
              width={48}
              height={48}
              className="w-full h-full object-cover"
              priority
            />
          </div>
          <h1 className="text-xl font-bold text-[#111111] dark:text-white font-tamil">
            {isTa ? "புதிய கடவுச்சொல் அமைக்கவும்" : "Choose a New Password"}
          </h1>
        </div>

        {done ? (
          <div className="space-y-4 text-center py-2">
            <div className="h-14 w-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center ring-8 ring-emerald-50 dark:ring-emerald-950/20">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <p className="text-xs text-[#333333] dark:text-zinc-200 leading-relaxed font-tamil">
              {isTa
                ? "உங்கள் கடவுச்சொல் மாற்றப்பட்டு, பழைய உள்நுழைவுகள் அனைத்தும் துண்டிக்கப்பட்டன. இப்போது புதிய கடவுச்சொல்லுடன் உள்நுழையவும்."
                : "Your password has been updated and all prior sessions have been signed out. You can sign in now."}
            </p>
            <Link
              href="/login"
              className="w-full h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-md font-tamil"
            >
              <span>{isTa ? "உள்நுழைய செல்லவும்" : "Sign In Now"}</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : !token ? (
          <div className="space-y-4 text-center py-2">
            <AlertCircle className="h-10 w-10 text-rose-500 mx-auto" />
            <p className="text-xs text-[#444444] dark:text-zinc-300 font-tamil">
              {isTa
                ? "கடவுச்சொல் மீட்டமைப்பு டோக்கன் காணப்படவில்லை. புதிய இணைப்பைப் பெறவும்."
                : "No reset token found in URL. Please request a new reset link."}
            </p>
            <Link
              href="/forgot-password"
              className="w-full h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-md font-tamil"
            >
              <span>{isTa ? "மீட்டமைப்பு இணைப்பைக் கோருக" : "Request Reset Link"}</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5 font-tamil"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="reset-password"
                className="block text-xs font-bold text-[#222222] dark:text-zinc-200 font-tamil"
              >
                {isTa ? "புதிய கடவுச்சொல் (New Password)" : "New Password"}
              </label>
              <div className="relative flex items-center">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#888888]" />
                <input
                  id="reset-password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full h-11 pl-10 pr-12 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-zinc-900 text-base sm:text-sm text-[#111111] dark:text-zinc-100 outline-none focus:border-[#0A6847]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#555555] dark:text-zinc-300 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/5 dark:border-white/5 space-y-1.5 text-[11px]">
              <div className="grid grid-cols-2 gap-1.5">
                <div className={`flex items-center gap-1.5 ${hasMinLength ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-[#555555] dark:text-zinc-400"}`}>
                  <CheckCircle2 className="h-3 w-3" />
                  <span>8+ {isTa ? "எழுத்துக்கள்" : "chars"}</span>
                </div>
                <div className={`flex items-center gap-1.5 ${hasUpperCase ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-[#555555] dark:text-zinc-400"}`}>
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{isTa ? "பெரிய எழுத்து (A-Z)" : "Uppercase"}</span>
                </div>
                <div className={`flex items-center gap-1.5 ${hasLowerCase ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-[#555555] dark:text-zinc-400"}`}>
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{isTa ? "சிறிய எழுத்து (a-z)" : "Lowercase"}</span>
                </div>
                <div className={`flex items-center gap-1.5 ${hasNumber ? "text-emerald-700 dark:text-emerald-400 font-semibold" : "text-[#555555] dark:text-zinc-400"}`}>
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{isTa ? "எண் (0-9)" : "Number"}</span>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reset-confirm-password"
                className="block text-xs font-bold text-[#222222] dark:text-zinc-200 font-tamil"
              >
                {isTa ? "கடவுச்சொல்லை உறுதிப்படுத்துக (Confirm Password)" : "Confirm New Password"}
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full h-11 px-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-zinc-900 text-base sm:text-sm text-[#111111] dark:text-zinc-100 outline-none focus:border-[#0A6847]"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !isPasswordValid || password !== confirmPassword}
              className="w-full min-h-[44px] h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] disabled:opacity-55 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer font-tamil"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>{isTa ? "கடவுச்சொல்லை மாற்றுக" : "Confirm Password Reset"}</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-[80vh] flex items-center justify-center p-8">
          <div className="w-8 h-8 rounded-full border-2 border-[#0A6847] border-t-transparent animate-spin" />
        </div>
      }
    >
      <ResetPasswordContent />
    </React.Suspense>
  );
}
