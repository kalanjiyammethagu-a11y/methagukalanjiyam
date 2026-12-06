"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  RefreshCw,
  Mail,
  ShieldCheck,
  Pencil,
} from "lucide-react";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const queryStatus = searchParams.get("status");
  const queryMessage = searchParams.get("message");

  // Scanner-safe confirm page: when ?token=... is present, wait for explicit user click ("confirm")
  const [status, setStatus] = React.useState<"confirm" | "loading" | "success" | "error" | "prompt">(
    queryStatus === "success"
      ? "success"
      : queryStatus === "error"
        ? "error"
        : token
          ? "confirm"
          : "prompt"
  );
  const [message, setMessage] = React.useState<string>(
    queryMessage ||
      (queryStatus === "success"
        ? "உங்கள் மின்னஞ்சல் வெற்றிகரமாக உறுதிப்படுத்தப்பட்டது! இப்போது நீங்கள் உள்நுழையலாம். (Email verified successfully)"
        : "")
  );

  const [website, setWebsite] = React.useState("");
  const [formToken, setFormToken] = React.useState("");

  // Resend state
  const [resendEmail, setResendEmail] = React.useState("");
  const [resendLoading, setResendLoading] = React.useState(false);
  const [resendCooldown, setResendCooldown] = React.useState(0);
  const [resendMessage, setResendMessage] = React.useState<string | null>(null);

  // Mistyped email correction state
  const [showCorrectEmail, setShowCorrectEmail] = React.useState(false);
  const [currentEmail, setCurrentEmail] = React.useState("");
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newEmail, setNewEmail] = React.useState("");
  const [updateLoading, setUpdateLoading] = React.useState(false);
  const [updateStatus, setUpdateStatus] = React.useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  React.useEffect(() => {
    fetch("/api/auth/form-token", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.form_token) setFormToken(String(data.form_token));
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => setResendCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const handleConfirmToken = async () => {
    if (!token || status === "loading") return;
    setStatus("loading");
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setStatus("success");
        setMessage("உங்கள் மின்னஞ்சல் வெற்றிகரமாக உறுதிப்படுத்தப்பட்டது! (Email verified successfully)");
      } else {
        setStatus("error");
        setMessage(data.error || "சரிபார்ப்பு இணைப்பு காலாவதியாகிவிட்டது அல்லது தவறானது.");
      }
    } catch {
      setStatus("error");
      setMessage("இணைப்பை சரிபார்க்கும் போது பிழை ஏற்பட்டது. தயவுசெய்து மீண்டும் முயற்சிக்கவும்.");
    }
  };

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resendEmail.trim() || resendCooldown > 0 || resendLoading) return;

    setResendLoading(true);
    setResendMessage(null);

    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: resendEmail.trim(),
          website,
          form_token: formToken || undefined,
        }),
      });

      const data = await res.json();
      setResendMessage(
        data.message ||
          "சரிபார்ப்பு இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்டது. (Verification link sent if eligible.)"
      );
      setResendCooldown(60);
    } catch {
      setResendMessage("பிழை ஏற்பட்டது. தயவுசெய்து சிறிது நேரம் கழித்து முயற்சிக்கவும்.");
    } finally {
      setResendLoading(false);
    }
  };

  const handleCorrectEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (updateLoading) return;
    setUpdateLoading(true);
    setUpdateStatus(null);

    try {
      const res = await fetch("/api/auth/update-unverified-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: currentEmail.trim().toLowerCase(),
          password: currentPassword,
          new_email: newEmail.trim().toLowerCase(),
          website,
          form_token: formToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setUpdateStatus({
          type: "ok",
          text:
            data.message ||
            "உங்கள் புதிய மின்னஞ்சலுக்கு சரிபார்ப்பு இணைப்பு அனுப்பப்பட்டுள்ளது. (Verification link sent to your updated email.)",
        });
        setCurrentEmail(newEmail.trim().toLowerCase());
        setCurrentPassword("");
        setNewEmail("");
      } else {
        setUpdateStatus({
          type: "err",
          text: data.error || "மின்னஞ்சலை மாற்ற முடியவில்லை. உங்கள் விவரங்களைச் சரிபார்க்கவும்.",
        });
      }
    } catch {
      setUpdateStatus({
        type: "err",
        text: "நெட்வொர்க் பிழை. மீண்டும் முயற்சிக்கவும்.",
      });
    } finally {
      setUpdateLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-12 sm:px-6">
      <div className="w-full max-w-md bg-white dark:bg-[#1a1a1a] rounded-3xl border border-black/10 dark:border-white/10 p-6 sm:p-8 shadow-xl text-center space-y-6">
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

        {status === "confirm" && (
          <div className="space-y-4 py-2">
            <div className="h-14 w-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-[#0A6847] dark:text-emerald-400 mx-auto flex items-center justify-center ring-8 ring-emerald-50 dark:ring-emerald-950/20">
              <ShieldCheck className="h-8 w-8" />
            </div>
            <h2 className="text-lg font-bold text-[#111111] dark:text-white font-tamil">
              மின்னஞ்சல் சரிபார்ப்பை உறுதிப்படுத்தவும்
            </h2>
            <p className="text-xs text-[#555555] dark:text-zinc-300 leading-relaxed font-tamil">
              உங்கள் கணக்கைச் செயல்படுத்த கீழே உள்ள பொத்தானைச் சொடுக்கவும். Click below to confirm and verify your email address.
            </p>
            <button
              type="button"
              onClick={handleConfirmToken}
              className="w-full min-h-[44px] h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer font-tamil"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>உறுதிப்படுத்துக (Verify My Email)</span>
            </button>
          </div>
        )}

        {status === "loading" && (
          <div className="space-y-4 py-6">
            <Loader2 className="h-10 w-10 text-[#0A6847] animate-spin mx-auto" />
            <h2 className="text-base font-bold text-[#111111] dark:text-white font-tamil">
              மின்னஞ்சலை சரிபார்க்கிறது...
            </h2>
            <p className="text-xs text-[#555555] dark:text-[#aaaaaa] font-sans">
              Verifying your email address, please hold on...
            </p>
          </div>
        )}

        {status === "success" && (
          <div className="space-y-4 py-4">
            <div className="h-14 w-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center ring-8 ring-emerald-50 dark:ring-emerald-950/20">
              <CheckCircle2 className="h-8 w-8" />
            </div>

            <h2 className="text-lg font-bold text-[#111111] dark:text-white font-tamil">
              சரிபார்ப்பு முடிந்தது!
            </h2>
            <p className="text-xs text-[#444444] dark:text-[#cccccc] leading-relaxed font-tamil">
              {message}
            </p>

            <div className="pt-2">
              <Link
                href="/login"
                className="w-full h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-md active:scale-98 font-tamil"
              >
                <span>உள்நுழைய செல்லவும் (Go to Login)</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        )}

        {(status === "error" || status === "prompt") && (
          <div className="space-y-5 py-2">
            <div
              className={`h-14 w-14 rounded-full mx-auto flex items-center justify-center ring-8 ${
                status === "error"
                  ? "bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 ring-rose-50 dark:ring-rose-950/20"
                  : "bg-emerald-100 dark:bg-emerald-950/60 text-[#0A6847] dark:text-emerald-400 ring-emerald-50 dark:ring-emerald-950/20"
              }`}
            >
              {status === "error" ? (
                <AlertCircle className="h-8 w-8" />
              ) : (
                <Mail className="h-8 w-8" />
              )}
            </div>

            <h2 className="text-lg font-bold text-[#111111] dark:text-white font-tamil leading-snug">
              {status === "error"
                ? "சரிபார்ப்பில் சிக்கல் (Verification Issue)"
                : "மின்னஞ்சல் சரிபார்ப்பு (Email Verification)"}
            </h2>
            <p className="text-xs text-[#555555] dark:text-[#aaaaaa] leading-relaxed font-tamil">
              {status === "error"
                ? message || "சரிபார்ப்பு இணைப்பு தவறானது அல்லது காலாவதியாகிவிட்டது."
                : "புதிய சரிபார்ப்பு இணைப்பைப் பெற உங்கள் பதிவு செய்யப்பட்ட மின்னஞ்சலை உள்ளிடவும். Enter your email to receive a new verification link."}
            </p>

            <form onSubmit={handleResend} className="space-y-3 pt-2 text-left">
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="verify-website">Website</label>
                <input
                  id="verify-website"
                  type="text"
                  name="website"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>

              <label
                htmlFor="resend-email"
                className="block text-xs font-semibold text-[#444444] dark:text-[#bbbbbb] font-tamil"
              >
                மின்னஞ்சல் முகவரி (Email Address):
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#888888]" />
                <input
                  id="resend-email"
                  type="email"
                  required
                  value={resendEmail}
                  onChange={(e) => setResendEmail(e.target.value)}
                  placeholder="your-email@example.com"
                  className="w-full min-h-[44px] h-11 pl-9 pr-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#222222] text-[#111111] dark:text-zinc-100 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 text-base sm:text-sm outline-none focus:border-[#0A6847]"
                />
              </div>

              {resendMessage && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-tamil leading-relaxed">
                  {resendMessage}
                </p>
              )}

              <button
                type="submit"
                disabled={resendLoading || !resendEmail || resendCooldown > 0}
                className="w-full min-h-[44px] h-11 rounded-xl bg-[#0A6847] hover:bg-[#085036] disabled:opacity-50 text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-all cursor-pointer font-tamil disabled:cursor-not-allowed"
              >
                {resendLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>
                  {resendCooldown > 0
                    ? `${resendCooldown} வினாடிகளில் மீண்டும் அனுப்பலாம் (${resendCooldown}s)`
                    : "புதிய இணைப்பை அனுப்புக (Resend Link)"}
                </span>
              </button>
            </form>

            {/* Mistyped email correction toggle */}
            <div className="pt-2 text-left border-t border-black/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setShowCorrectEmail((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A6847] dark:text-emerald-400 hover:underline cursor-pointer min-h-[36px]"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>தவறான மின்னஞ்சலை மாற்றவும் (Mistyped your email? Fix it)</span>
              </button>

              {showCorrectEmail && (
                <form onSubmit={handleCorrectEmail} className="mt-3 space-y-2.5 p-3.5 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/10 dark:border-white/10">
                  <input
                    type="email"
                    required
                    value={currentEmail}
                    onChange={(e) => setCurrentEmail(e.target.value)}
                    placeholder="Current registered email"
                    className="w-full h-10 px-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#222222] text-xs outline-none focus:border-[#0A6847]"
                  />
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Account password"
                    className="w-full h-10 px-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#222222] text-xs outline-none focus:border-[#0A6847]"
                  />
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Corrected email address"
                    className="w-full h-10 px-3 rounded-xl border border-black/15 dark:border-white/15 bg-white dark:bg-[#222222] text-xs outline-none focus:border-[#0A6847]"
                  />
                  {updateStatus && (
                    <p
                      className={`text-xs font-tamil ${
                        updateStatus.type === "ok"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {updateStatus.text}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={updateLoading}
                    className="w-full h-10 rounded-xl bg-[#0A6847] hover:bg-[#085036] disabled:opacity-55 text-white font-bold text-xs cursor-pointer"
                  >
                    {updateLoading ? "Updating..." : "Update Email & Resend Verification"}
                  </button>
                </form>
              )}
            </div>

            <div className="pt-2 border-t border-black/10 dark:border-white/10">
              <Link
                href="/login"
                className="text-xs text-[#555555] dark:text-zinc-300 hover:text-[#0A6847] dark:hover:text-emerald-400 font-semibold underline underline-offset-4"
              >
                உள்நுழைவுப் பக்கத்திற்கு செல்ல (Back to Login)
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-[80vh] flex items-center justify-center p-8">
          <div className="w-8 h-8 rounded-full border-2 border-[#0A6847] border-t-transparent animate-spin" />
        </div>
      }
    >
      <VerifyEmailContent />
    </React.Suspense>
  );
}
