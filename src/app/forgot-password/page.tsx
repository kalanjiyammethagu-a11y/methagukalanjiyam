"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { Mail, ArrowLeft, ArrowRight, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export default function ForgotPasswordPage() {
  const { locale } = useLanguage();
  const isTa = locale === "ta";

  const [email, setEmail] = React.useState("");
  const [website, setWebsite] = React.useState("");
  const [formToken, setFormToken] = React.useState<string>("");
  const [loading, setLoading] = React.useState(false);
  const [cooldown, setCooldown] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch("/api/auth/form-token", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.form_token) setFormToken(String(data.form_token));
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || cooldown > 0) return;
    setError(null);
    setSuccessMessage(null);

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError(
        isTa
          ? "சரியான மின்னஞ்சல் முகவரியை உள்ளிடுக."
          : "Please enter a valid email address."
      );
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          website,
          form_token: formToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          data.error ||
            (isTa
              ? "கோரிக்கையைச் செயல்படுத்த முடியவில்லை. சிறிது நேரம் கழித்து முயற்சிக்கவும்."
              : "Could not process request. Please try again shortly.")
        );
      } else {
        setSuccessMessage(
          data.message ||
            (isTa
              ? "தகுதியுள்ள கணக்கு இருந்தால், கடவுச்சொல் மீட்டமைப்பு இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்டுள்ளது (30 நிமிடங்கள் செல்லுபடியாகும்)."
              : "If an eligible account exists for that email address, a password reset link has been sent (valid for 30 minutes).")
        );
        setCooldown(60);
      }
    } catch {
      setError(
        isTa
          ? "நெட்வொர்க் பிழை ஏற்பட்டது. மீண்டும் முயற்சிக்கவும்."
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
            {isTa ? "கடவுச்சொல் மீட்டமைப்பு" : "Reset Your Password"}
          </h1>
          <p className="text-xs text-[#555555] dark:text-zinc-300 font-tamil leading-relaxed">
            {isTa
              ? "உங்கள் பதிவு செய்யப்பட்ட மின்னஞ்சல் முகவரியை உள்ளிடவும். 30 நிமிடங்கள் செல்லுபடியாகும் மீட்டமைப்பு இணைப்பை அனுப்புவோம்."
              : "Enter your account email address. If eligible, we will send a single-use reset link valid for 30 minutes."}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5 font-tamil"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2.5 font-tamil"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Invisible honeypot */}
          <div className="sr-only" aria-hidden="true">
            <label htmlFor="forgot-website">Website</label>
            <input
              id="forgot-website"
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="forgot-email"
              className="block text-xs font-bold text-[#222222] dark:text-zinc-200 font-tamil"
            >
              {isTa ? "மின்னஞ்சல் முகவரி (Email Address)" : "Email Address"}
            </label>
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#888888]" />
              <input
                id="forgot-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-zinc-900 text-base sm:text-sm text-[#111111] dark:text-zinc-100 placeholder:text-zinc-500 outline-none focus:ring-2 focus:ring-[#0A6847]/30 focus:border-[#0A6847]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || cooldown > 0 || !email.trim()}
            className="w-full min-h-[44px] h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] disabled:opacity-55 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer font-tamil disabled:cursor-not-allowed"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <span>
                  {cooldown > 0
                    ? isTa
                      ? `${cooldown} வினாடிகளில் மீண்டும் முயற்சிக்கலாம்`
                      : `Please wait ${cooldown}s`
                    : isTa
                      ? "மீட்டமைப்பு இணைப்பை அனுப்புக"
                      : "Send Reset Link"}
                </span>
                {cooldown === 0 && <ArrowRight className="h-4 w-4" />}
              </>
            )}
          </button>
        </form>

        <div className="pt-3 border-t border-black/10 dark:border-white/10 text-center space-y-1.5">
          <p className="text-[11px] text-[#666666] dark:text-zinc-400 font-tamil">
            {isTa
              ? "வாரத்திற்கு அதிகபட்சம் 3 மீட்டமைப்புகள் அனுமதிக்கப்படும்."
              : "Up to 3 password resets per 7 days are allowed per account."}
          </p>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A6847] dark:text-emerald-400 hover:underline min-h-[40px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isTa ? "உள்நுழைவுக்குத் திரும்பு" : "Back to Sign In"}</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
