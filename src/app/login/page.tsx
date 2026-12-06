"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  BookOpen,
  User,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import { ArchivalWaxSealIcon } from "@/components/ui/Icons";
import { Button } from "@/components/ui/Button";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { useLanguage } from "@/context/LanguageContext";
import { cn } from "@/lib/utils";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawRedirect = searchParams.get("redirectTo") || searchParams.get("redirect") || "/account";
  const redirectTo = rawRedirect.startsWith("/") && !rawRedirect.startsWith("//") ? rawRedirect : "/account";
  const isFromCart = redirectTo === "/cart" || redirectTo.includes("cart");
  const { locale } = useLanguage();
  const isTa = locale === "ta";

  const [tab, setTab] = React.useState<"login" | "register">("login");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [fullName, setFullName] = React.useState("");
  const [acceptedTerms, setAcceptedTerms] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [serverSuccess, setServerSuccess] = React.useState<string | null>(null);
  const [showResendVerification, setShowResendVerification] = React.useState(false);
  const [resendCooldown, setResendCooldown] = React.useState(0);
  const [resendingEmail, setResendingEmail] = React.useState(false);
  const [touched, setTouched] = React.useState<Record<string, boolean>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [website, setWebsite] = React.useState("");
  const [formToken, setFormToken] = React.useState("");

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

  const handleResendVerification = async () => {
    if (!email.trim() || resendCooldown > 0 || resendingEmail) return;
    setResendingEmail(true);
    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          website,
          form_token: formToken || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setServerSuccess(
        data.message ||
        (isTa
          ? "சரிபார்ப்பு இணைப்பு உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்டுள்ளது."
          : "A verification link has been sent to your inbox.")
      );
      setResendCooldown(60);
    } catch {
      setServerError(
        isTa ? "சரிபார்ப்பு மின்னஞ்சல் அனுப்புவதில் பிழை." : "Failed to resend verification email."
      );
    } finally {
      setResendingEmail(false);
    }
  };

  const validate = (field: string, val: string): string | null => {
    if (field === "email") {
      if (!val.trim()) return isTa ? "மின்னஞ்சலை உள்ளிடுக" : "Please enter email address";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) return isTa ? "சரியான மின்னஞ்சலை உள்ளிடுக" : "Enter a valid email address";
      return null;
    }
    if (field === "password") {
      if (!val) return isTa ? "கடவுச்சொல்லை உள்ளிடுக" : "Please enter password";
      if (tab === "register") {
        if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(val)) {
          return isTa
            ? "குறைந்தது 8 எழுத்துகள் (பெரிய எழுத்து, சிறிய எழுத்து மற்றும் எண்) தேவை"
            : "Password must be 8+ chars with uppercase, lowercase, and number";
        }
      } else if (val.length < 6) {
        return isTa ? "குறைந்தது 6 எழுத்துக்கள் தேவை" : "Password must be at least 6 characters";
      }
      return null;
    }
    if (field === "fullName" && tab === "register") {
      if (!val.trim()) return isTa ? "முழுப் பெயரை உள்ளிடுக" : "Please enter full name";
      if (val.trim().length < 3) return isTa ? "குறைந்தது 3 எழுத்துக்கள் தேவை" : "Name must be at least 3 characters";
      return null;
    }
    return null;
  };

  const handleBlur = (field: string, val: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const err = validate(field, val);
    setErrors((prev) => {
      const next = { ...prev };
      if (err) next[field] = err;
      else delete next[field];
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    setServerSuccess(null);
    setShowResendVerification(false);

    const newErrors: Record<string, string> = {};
    const eErr = validate("email", email);
    if (eErr) newErrors.email = eErr;
    const passErr = validate("password", password);
    if (passErr) newErrors.password = passErr;

    if (tab === "register") {
      const fnErr = validate("fullName", fullName);
      if (fnErr) newErrors.fullName = fnErr;
      if (!acceptedTerms) {
        newErrors.terms = isTa
          ? "விதிமுறைகள் & நிபந்தனைகளை ஏற்க வேண்டும்."
          : "You must agree to the Terms & Conditions.";
      }
    }

    if (Object.keys(newErrors).length > 0) {
      setTouched({ email: true, password: true, fullName: true });
      setErrors(newErrors);
      return;
    }

    setLoading(true);

    try {
      if (tab === "login") {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
        });

        const data = await res.json();

        if (!res.ok) {
          if (data.error === "email_unverified") {
            setShowResendVerification(true);
            setServerError(
              isTa
                ? "உங்கள் மின்னஞ்சல் இன்னும் உறுதிப்படுத்தப்படவில்லை. தயவுசெய்து உங்கள் மின்னஞ்சலில் வந்துள்ள சரிபார்ப்பு இணைப்பைச் சொடுக்கி உறுதிப்படுத்தவும்."
                : "Your email is not verified yet. Please verify via the link sent to your inbox before signing in."
            );
          } else {
            setServerError(
              isTa
                ? "தவறான மின்னஞ்சல் அல்லது கடவுச்சொல். தயவுசெய்து உங்கள் விவரங்களை சரிபார்க்கவும்."
                : "Invalid credentials. Please verify your email and password."
            );
          }
          setLoading(false);
          return;
        }

        router.push(redirectTo);
        router.refresh();
      } else {
        const res = await fetch("/api/auth/signup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            password,
            full_name: fullName.trim(),
            locale: isTa ? "ta" : "en",
            accepted_terms: true,
            website,
            form_token: formToken || undefined,
          }),
        });

        const data = await res.json();

        if (!res.ok) {
          setServerError(
            data.error ||
            (isTa
              ? "கணக்கு உருவாக்குவதில் சிக்கல் ஏற்பட்டது. தயவுசெய்து மீண்டும் முயற்சிக்கவும்."
              : "Registration failed. Please try again.")
          );
          setLoading(false);
          return;
        }

        // Strict verification required before signing in
        setShowResendVerification(true);
        setResendCooldown(60);
        setServerSuccess(
          isTa
            ? "கணக்கு உருவாக்கப்பட்டது! உங்கள் மின்னஞ்சலுக்கு அனுப்பப்பட்ட சரிபார்ப்பு இணைப்பை உறுதிப்படுத்திய பிறகு உள்நுழையவும்."
            : "Account created! Please click the verification link sent to your email before signing in."
        );
        setLoading(false);
      }
    } catch (err: unknown) {
      console.error("Authentication exception:", err);
      setServerError(
        isTa
          ? "சேவையகத்தில் எதிர்பாராத பிழை ஏற்பட்டது. தயவுசெய்து சிறிது நேரம் கழித்து முயற்சிக்கவும்."
          : "An unexpected server error occurred. Please try again."
      );
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] pb-24">
      {/* Top Breadcrumbs */}
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 pt-6 pb-4">
        <Breadcrumbs
          items={[
            { label: isTa ? "உள்நுழைவு" : "Sign In" },
          ]}
        />
      </div>

      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 pt-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          {/* Brand Story & Trust Reassurance (Order 2 on mobile to keep login form above fold) */}
          <div className="order-2 lg:order-1 lg:col-span-5 rounded-3xl p-6 sm:p-8 border border-black/10 dark:border-white/10 bg-[#0A5339] bg-gradient-to-br from-emerald-900 via-[#0A6847] to-neutral-900 text-white flex flex-col justify-between space-y-8 shadow-xl">
            <div className="space-y-6">
              <div className="flex items-center gap-3">
                <div className="relative h-12 w-12 rounded-full overflow-hidden border-2 border-white/30 bg-white shrink-0 shadow-md">
                  <Image
                    src="/icons/favicon.png"
                    alt="மேதகு களஞ்சியம்"
                    width={48}
                    height={48}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div>
                  <h2 className="font-bold text-lg font-tamil text-white leading-tight">
                    மேதகு களஞ்சியம்
                  </h2>
                  <p className="text-xs text-emerald-200/80 font-medium tracking-wide">
                    Rare Tamil Literature & Archives
                  </p>
                </div>
              </div>

              <div className="space-y-4 pt-2">
                <h3 className="text-xl sm:text-2xl font-bold font-tamil leading-snug text-white">
                  {isTa
                    ? "வரலாற்றுப் பெட்டகத்தை உங்கள் கைகளில் ஏந்துங்கள்"
                    : "Authentic Historical Tamil Literature"}
                </h3>
                <p className="text-xs sm:text-sm text-emerald-100/90 font-tamil leading-relaxed">
                  {isTa
                    ? "ஆவணப் பதிவுகள், நினைவுக் குறிப்புகள், வரலாற்று ஆய்வுகள் மற்றும் அரிய நூல்களைப் பாதுகாப்பான அஞ்சல் வழி விநியோகத்தில் பெறுங்கள்."
                    : "Access authenticated monographs, historical records, memoirs, and literature delivered securely to your doorstep."}
                </p>
              </div>

              {/* Verified Trust Badges */}
              <div className="space-y-3 pt-4 border-t border-white/15">
                <div className="flex items-center gap-3 text-xs text-emerald-100 font-tamil">
                  <div className="h-6 w-6 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                    <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
                  </div>
                  <span>{isTa ? "நம்பகமான Razorpay பாதுகாப்பான பரிவர்த்தனை" : "Secure encrypted payments via Razorpay"}</span>
                </div>
                <div className="flex items-center gap-3 text-xs text-emerald-100 font-tamil">
                  <div className="h-6 w-6 rounded-full bg-white/10 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
                  </div>
                  <span>{isTa ? "இந்தியா முழுவதும் வேகமான அஞ்சல் சேவை (India Post & ST)" : "All-India insured dispatch (India Post & ST Courier)"}</span>
                </div>
              </div>
            </div>

            <div className="pt-6 border-t border-white/10 flex items-center justify-between text-xs text-emerald-100/90 font-tamil">
              <span>{isTa ? "© 2026 மேதகு களஞ்சியம்" : "© 2026 Methagu Kalanjiyam"}</span>
              <span className="flex items-center gap-1">
                <ArchivalWaxSealIcon className="h-4 w-4 text-amber-400" />
                <span>{isTa ? "அங்கீகரிக்கப்பட்ட காப்பகம்" : "Verified Archive"}</span>
              </span>
            </div>
          </div>

          {/* Form Card (Order 1 on mobile to render above the fold) */}
          <div className="order-1 lg:order-2 lg:col-span-7 glass-panel rounded-3xl p-6 sm:p-10 border border-black/10 dark:border-white/10 bg-white/95 dark:bg-[#18181B]/95 shadow-xl flex flex-col justify-between">
            <div>
              {/* Cart Return Reassurance Banner (Eliminates login anxiety) */}
              {isFromCart && (
                <div className="mb-6 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 flex items-start gap-3 shadow-xs animate-in fade-in duration-300">
                  <CheckCircle2 className="h-5 w-5 text-[#0A6847] dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm font-tamil text-emerald-950 dark:text-emerald-200">
                    <p className="font-bold">
                      {isTa
                        ? "உங்கள் கூடைப் புத்தகங்கள் மற்றும் முகவரி பத்திரமாக சேமிக்கப்பட்டுள்ளன!"
                        : "Your cart items and delivery address are safely saved!"}
                    </p>
                    <p className="mt-0.5 text-emerald-800/90 dark:text-emerald-300/90 text-xs">
                      {isTa
                        ? "ஆர்டரை உடனடியாக நிறைவு செய்ய உள்நுழையவும் அல்லது புதிய கணக்கைத் தொடங்கவும்."
                        : "Please sign in or create an account to proceed to payment."}
                    </p>
                  </div>
                </div>
              )}

              {/* Tab Selector: Login vs Register */}
              <div className="flex items-center p-1 bg-black/[0.04] dark:bg-white/[0.06] rounded-2xl mb-6 border border-black/5 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setTab("login");
                    setServerError(null);
                    setServerSuccess(null);
                  }}
                  className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-bold font-tamil transition-all cursor-pointer min-h-[44px] ${tab === "login"
                    ? "bg-white dark:bg-zinc-800 text-[#0A6847] dark:text-emerald-400 shadow-sm"
                    : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white"
                    }`}
                >
                  {isTa ? "உள்நுழைவு (Sign In)" : "Sign In"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab("register");
                    setServerError(null);
                    setServerSuccess(null);
                  }}
                  className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-bold font-tamil transition-all cursor-pointer min-h-[44px] ${tab === "register"
                    ? "bg-white dark:bg-zinc-800 text-[#0A6847] dark:text-emerald-400 shadow-sm"
                    : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white"
                    }`}
                >
                  {isTa ? "புதிய பதிவு (Register)" : "Create Account"}
                </button>
              </div>

              {/* Title & Context */}
              <div className="mb-6">
                <h1 className="text-xl sm:text-2xl font-bold font-tamil text-[#111111] dark:text-zinc-100 tracking-tight">
                  {tab === "login"
                    ? isTa
                      ? "வாசகர் உள்நுழைவு"
                      : "Reader Sign In"
                    : isTa
                      ? "புதிய வாசகர் பதிவு"
                      : "New Reader Registration"}
                </h1>
                <p className="text-xs sm:text-sm text-[#555555] dark:text-zinc-300 font-tamil mt-1">
                  {tab === "login"
                    ? isTa
                      ? "உங்கள் நூலகம் மற்றும் முந்தைய ஆர்டர்களைப் பார்க்க உள்நுழையவும்."
                      : "Access your saved reading list, addresses, and order history."
                    : isTa
                      ? "மேதகு களஞ்சியத்தில் இணைந்து அரிய வரலாற்று நூல்களைப் பெறுங்கள்."
                      : "Create your reader account for expedited checkout and order tracking."}
                </p>
              </div>

              {/* Server-side Alert Feedback */}
              {serverError && (
                <div className="mb-4 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs sm:text-sm font-tamil space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <span>{serverError}</span>
                  </div>
                  {showResendVerification && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || resendingEmail}
                        onClick={handleResendVerification}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200 text-xs font-bold hover:bg-rose-100/60 dark:hover:bg-rose-900/50 disabled:opacity-60 cursor-pointer min-h-[36px]"
                      >
                        <span>
                          {resendCooldown > 0
                            ? isTa
                              ? `${resendCooldown} வினாடிகளில் மீண்டும் அனுப்பலாம்`
                              : `Resend verification in ${resendCooldown}s`
                            : isTa
                              ? "சரிபார்ப்பு இணைப்பை மீண்டும் அனுப்புக"
                              : "Resend verification email"}
                        </span>
                      </button>
                      <Link
                        href="/verify-email"
                        className="inline-flex items-center px-2.5 py-1.5 text-xs font-semibold text-rose-900 dark:text-rose-200 underline min-h-[36px]"
                      >
                        {isTa ? "தவறான மின்னஞ்சலை மாற்றவும்" : "Mistyped email?"}
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {serverSuccess && (
                <div className="mb-4 p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-tamil space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{serverSuccess}</span>
                  </div>
                  {showResendVerification && (
                    <button
                      type="button"
                      disabled={resendCooldown > 0 || resendingEmail}
                      onClick={handleResendVerification}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-xs font-bold hover:bg-emerald-100/60 dark:hover:bg-emerald-900/50 disabled:opacity-60 cursor-pointer min-h-[36px]"
                    >
                      <span>
                        {resendCooldown > 0
                          ? isTa
                            ? `${resendCooldown} வினாடிகளில் மீண்டும் அனுப்பலாம்`
                            : `Resend link in ${resendCooldown}s`
                          : isTa
                            ? "இணைப்பை மீண்டும் அனுப்புக"
                            : "Resend verification email"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              {tab === "register" && (
                <div className="space-y-1.5">
                  <label htmlFor="login-fullName" className="text-xs font-bold text-[#222222] dark:text-zinc-200 font-tamil block">
                    {isTa ? "முழுப் பெயர் (Full Name)" : "Full Name"}
                  </label>
                  <input
                    id="login-fullName"
                    type="text"
                    name="name"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (touched.fullName) {
                        const err = validate("fullName", e.target.value);
                        setErrors((prev) => ({ ...prev, fullName: err || "" }));
                      }
                    }}
                    onBlur={() => handleBlur("fullName", fullName)}
                    aria-invalid={Boolean(touched.fullName && errors.fullName)}
                    placeholder={isTa ? "எ.கா. க. தமிழரசன்" : "e.g. Tamilarasan"}
                    className={cn(
                      "w-full px-4 py-2.5 rounded-xl border bg-white dark:bg-zinc-900 text-base sm:text-sm font-tamil text-[#111111] dark:text-zinc-100 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 transition-all min-h-[44px]",
                      touched.fullName && errors.fullName
                        ? "border-rose-400 focus:ring-rose-200 focus:border-rose-500"
                        : "border-black/12 dark:border-white/15 focus:ring-[#0A6847]/30 focus:border-[#0A6847]"
                    )}
                  />
                  {touched.fullName && errors.fullName && (
                    <p className="text-xs text-rose-600 dark:text-rose-400 font-tamil flex items-center gap-1 mt-1">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      <span>{errors.fullName}</span>
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="login-email" className="text-xs font-bold text-[#222222] dark:text-zinc-200 font-tamil block">
                  {isTa ? "மின்னஞ்சல் (Email Address)" : "Email Address"}
                </label>
                <input
                  id="login-email"
                  type="email"
                  name="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (touched.email) {
                      const err = validate("email", e.target.value);
                      setErrors((prev) => ({ ...prev, email: err || "" }));
                    }
                  }}
                  onBlur={() => handleBlur("email", email)}
                  aria-invalid={Boolean(touched.email && errors.email)}
                  placeholder="name@example.com"
                  className={cn(
                    "w-full px-4 py-2.5 rounded-xl border bg-white dark:bg-zinc-900 text-base sm:text-sm text-[#111111] dark:text-zinc-100 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 transition-all min-h-[44px]",
                    touched.email && errors.email
                      ? "border-rose-400 focus:ring-rose-200 focus:border-rose-500"
                      : "border-black/12 dark:border-white/15 focus:ring-[#0A6847]/30 focus:border-[#0A6847]"
                  )}
                />
                {touched.email && errors.email && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 font-tamil flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.email}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="login-password" className="text-xs font-bold text-[#222222] dark:text-zinc-200 font-tamil block">
                    {isTa ? "கடவுச்சொல் (Password)" : "Password"}
                  </label>
                  {tab === "login" && (
                    <Link
                      href="/forgot-password"
                      className="text-xs font-semibold text-[#0A6847] dark:text-emerald-400 hover:underline font-tamil"
                    >
                      {isTa ? "கடவுச்சொல் மறந்ததா?" : "Forgot password?"}
                    </Link>
                  )}
                </div>
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="login-website">Website</label>
                  <input
                    id="login-website"
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                </div>
                <input
                  id="login-password"
                  type="password"
                  name="password"
                  autoComplete={tab === "login" ? "current-password" : "new-password"}
                  required
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (touched.password) {
                      const err = validate("password", e.target.value);
                      setErrors((prev) => ({ ...prev, password: err || "" }));
                    }
                  }}
                  onBlur={() => handleBlur("password", password)}
                  aria-invalid={Boolean(touched.password && errors.password)}
                  placeholder="••••••••"
                  className={cn(
                    "w-full px-4 py-2.5 rounded-xl border bg-white dark:bg-zinc-900 text-base sm:text-sm text-[#111111] dark:text-zinc-100 placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-none focus:ring-2 transition-all min-h-[44px]",
                    touched.password && errors.password
                      ? "border-rose-400 focus:ring-rose-200 focus:border-rose-500"
                      : "border-black/12 dark:border-white/15 focus:ring-[#0A6847]/30 focus:border-[#0A6847]"
                  )}
                />
                {touched.password && errors.password && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 font-tamil flex items-center gap-1 mt-1">
                    <AlertCircle className="h-3 w-3 shrink-0" />
                    <span>{errors.password}</span>
                  </p>
                )}
              </div>

              {tab === "register" && (
                <div className="space-y-1">
                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => {
                        setAcceptedTerms(e.target.checked);
                        if (e.target.checked) {
                          setErrors((prev) => ({ ...prev, terms: "" }));
                        }
                      }}
                      className="mt-0.5 h-4 w-4 accent-[#0A6847] rounded cursor-pointer shrink-0"
                    />
                    <span className="text-xs text-[#333333] dark:text-zinc-200 font-tamil leading-relaxed">
                      {isTa ? (
                        <>
                          நான்{" "}
                          <Link
                            href="/terms"
                            target="_blank"
                            className="text-[#0A6847] dark:text-emerald-400 font-bold underline"
                          >
                            விதிமுறைகள் & நிபந்தனைகளை
                          </Link>{" "}
                          ஏற்றுக்கொள்கிறேன். *
                        </>
                      ) : (
                        <>
                          I agree to the{" "}
                          <Link
                            href="/terms"
                            target="_blank"
                            className="text-[#0A6847] dark:text-emerald-400 font-bold underline"
                          >
                            Terms & Conditions
                          </Link>
                          . *
                        </>
                      )}
                    </span>
                  </label>
                  {errors.terms && (
                    <p className="text-xs text-rose-600 dark:text-rose-400 font-tamil flex items-center gap-1">
                      <AlertCircle className="h-3 w-3 shrink-0" />
                      <span>{errors.terms}</span>
                    </p>
                  )}
                </div>
              )}

              {/* Submit CTA button (Fitts's Law ≥44px) */}
              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full justify-center min-h-[48px] text-sm font-tamil mt-2 cursor-pointer"
                disabled={loading}
              >
                {loading ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{isTa ? "சரிபார்க்கப்படுகிறது..." : "Authenticating..."}</span>
                  </span>
                ) : (
                  <span className="flex items-center gap-2">
                    <span>
                      {tab === "login"
                        ? isTa
                          ? "உள்நுழைக"
                          : "Sign In"
                        : isTa
                          ? "கணக்கை உருவாக்குக"
                          : "Create Account"}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </span>
                )}
              </Button>
            </form>

            {/* Quick Navigation Footer */}
            <div className="pt-4 border-t border-black/8 dark:border-white/10 text-center space-y-2">
              <p className="text-xs text-[#555555] dark:text-zinc-400 font-tamil">
                {isTa
                  ? "கணக்கு இல்லாமலும் நீங்கள் தொடரலாம்:"
                  : "Quick navigation without password:"}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/books"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#555555] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:underline min-h-[44px] px-2"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>{isTa ? "நூல்களின் பட்டியல்" : "Browse Books"}</span>
                </Link>
                <span className="text-[#666666] dark:text-zinc-400" aria-hidden="true">•</span>
                <Link
                  href="/cart"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A6847] dark:text-emerald-400 hover:underline min-h-[44px] px-2"
                >
                  <User className="h-3.5 w-3.5" />
                  <span>{isTa ? "கூடை & செக்அவுட்" : "Cart & Checkout"}</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-[100dvh] flex items-center justify-center p-8">
          <div className="w-8 h-8 rounded-full border-2 border-[#0A6847] border-t-transparent animate-spin" />
        </div>
      }
    >
      <LoginForm />
    </React.Suspense>
  );
}
