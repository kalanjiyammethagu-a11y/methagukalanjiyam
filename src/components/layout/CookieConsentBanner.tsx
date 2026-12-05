"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cookie, ShieldCheck } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

const CONSENT_STORAGE_KEY = "mk_cookie_consent_v1";

export type CookieConsentChoice = "all" | "essential";

function persistConsentCookie(choice: CookieConsentChoice) {
  try {
    localStorage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ choice, updatedAt: new Date().toISOString() })
    );
  } catch {
    // Ignore storage quota errors
  }
  const secureFlag = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `mk_cookie_consent=${choice}; path=/; max-age=31536000; SameSite=Lax${secureFlag}`;
}

export function CookieConsentBanner() {
  const pathname = usePathname();
  const { locale } = useLanguage();
  const isTa = locale === "ta";
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    if (pathname?.startsWith("/admin")) {
      setVisible(false);
      return;
    }
    try {
      const saved = localStorage.getItem(CONSENT_STORAGE_KEY);
      if (!saved) {
        setVisible(true);
      }
    } catch {
      setVisible(true);
    }
  }, [pathname]);

  if (!visible || pathname?.startsWith("/admin")) {
    return null;
  }

  const handleChoice = (choice: CookieConsentChoice) => {
    persistConsentCookie(choice);
    setVisible(false);
  };

  return (
    <aside
      role="dialog"
      aria-live="polite"
      aria-label={isTa ? "குக்கீ ஒப்புதல் அறிவிப்பு" : "Cookie Consent"}
      className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] sm:bottom-5 left-2.5 right-2.5 sm:left-5 sm:right-auto sm:max-w-md z-[150] max-h-[100dvh] overflow-y-auto rounded-2xl border border-black/10 dark:border-white/15 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-2xl p-3 sm:p-5 space-y-2 sm:space-y-3"
    >
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-xl bg-[#0A6847]/10 dark:bg-emerald-500/20 text-[#0A6847] dark:text-emerald-400 flex items-center justify-center shrink-0">
          <Cookie className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <h2 className="text-xs sm:text-sm font-bold text-[#111111] dark:text-zinc-100 font-tamil flex items-center gap-1.5">
            <span>{isTa ? "குக்கீகள் & தனியுரிமை ஒப்புதல்" : "Cookies & Privacy Consent"}</span>
            <ShieldCheck className="h-3.5 w-3.5 text-[#0A6847] dark:text-emerald-400 shrink-0" />
          </h2>
          <p className="text-[11px] sm:text-xs text-[#444444] dark:text-zinc-300 font-tamil leading-relaxed">
            {isTa ? (
              <>
                உள்நுழைவு, கூடை (Cart), மற்றும் மொழி விருப்பங்களைப் பாதுகாப்பாகச் சேமிக்க அத்தியாவசிய குக்கீகளைப் பயன்படுத்துகிறோம்.{" "}
                <Link href="/privacy" className="text-[#0A6847] dark:text-emerald-400 font-bold underline">
                  தனியுரிமைக் கொள்கை
                </Link>{" "}
                &amp;{" "}
                <Link href="/terms" className="text-[#0A6847] dark:text-emerald-400 font-bold underline">
                  விதிமுறைகள்
                </Link>
                .
              </>
            ) : (
              <>
                We use essential cookies for sign-in, shopping cart, and language preferences in compliance with privacy laws. Read our{" "}
                <Link href="/privacy" className="text-[#0A6847] dark:text-emerald-400 font-bold underline">
                  Privacy Policy
                </Link>{" "}
                &amp;{" "}
                <Link href="/terms" className="text-[#0A6847] dark:text-emerald-400 font-bold underline">
                  Terms
                </Link>
                .
              </>
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => handleChoice("essential")}
          className="min-h-[44px] px-3 py-1.5 rounded-xl border border-black/15 dark:border-white/20 text-xs font-bold text-[#333333] dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer font-tamil"
        >
          {isTa ? "அத்தியாவசியமானவை மட்டும்" : "Essential Only"}
        </button>
        <button
          type="button"
          onClick={() => handleChoice("all")}
          className="min-h-[44px] px-3.5 py-1.5 rounded-xl bg-[#0A6847] hover:bg-[#085237] text-white text-xs font-bold shadow-xs transition-colors cursor-pointer font-tamil"
        >
          {isTa ? "அனைத்தையும் ஏற்கிறேன்" : "Accept All"}
        </button>
      </div>
    </aside>
  );
}
