"use client";

import * as React from "react";
import Link from "next/link";
import {
  Save,
  CheckCircle2,
  Phone,
  Truck,
  ShieldCheck,
  Server,
  ArrowUpRight,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
} from "lucide-react";

export default function AdminSettingsPage() {
  const [toastMessage, setToastMessage] = React.useState<string | null>(null);
  const [saveStatus, setSaveStatus] = React.useState<{ type: "success" | "error"; message: string } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [backupCount, setBackupCount] = React.useState<number | null>(null);
  const [generatedBackupCodes, setGeneratedBackupCodes] = React.useState<string[]>([]);
  const [generatingBackup, setGeneratingBackup] = React.useState(false);
  const [copiedBackup, setCopiedBackup] = React.useState(false);

  // Email quota & admin-assisted user recovery state
  const [quotaStatus, setQuotaStatus] = React.useState<{
    dailyUsed: number;
    dailyCap: number;
    monthlyUsed: number;
    monthlyCap: number;
    criticalReserve: number;
    alertLevel: "ok" | "warn_70" | "critical_90";
  } | null>(null);
  const [authEvents, setAuthEvents] = React.useState<
    Array<{ id: string; event_type: string; email?: string | null; ip_address?: string | null; created_at: string }>
  >([]);
  const [recoveryEmail, setRecoveryEmail] = React.useState("");
  const [recoveryBusy, setRecoveryBusy] = React.useState(false);
  const [recoveryResult, setRecoveryResult] = React.useState<string | null>(null);

  // Form states
  const [storeName, setStoreName] = React.useState("Methagu Kalanjiyam");
  const [storeNameTa, setStoreNameTa] = React.useState("மேதகு களஞ்சியம்");
  const [phone, setPhone] = React.useState("+91 63846 54946");
  const [altPhone, setAltPhone] = React.useState("+91 63846 54946");
  const [tnShippingFee, setTnShippingFee] = React.useState(60);
  const [otherShippingFee, setOtherShippingFee] = React.useState(100);
  const [freeShippingThreshold, setFreeShippingThreshold] = React.useState(1000);
  const [udyamId, setUdyamId] = React.useState("UDYAM-TN-18-0101323");
  const [upiId, setUpiId] = React.useState("methagukalanjiyam@oksbi");
  const [pincodeMode, setPincodeMode] = React.useState("all_india");
  const [pincodeNote, setPincodeNote] = React.useState(
    "Speed Post (India Post) provides pan-India delivery to all 19,100+ postal PIN codes across all 28 states & 8 UTs. ST Courier covers Tamil Nadu, Puducherry and South India."
  );
  const [pincodeNoteTa, setPincodeNoteTa] = React.useState(
    "இந்தியா முழுவதும் 19,100+ அஞ்சல் குறியீடுகளுக்கு விரைவு அஞ்சல் மற்றும் தமிழ்நாடு / புதுச்சேரிக்கு ST கூரியர் சேவை."
  );
  const [termsTitleTa, setTermsTitleTa] = React.useState("விதிமுறைகளும் நிபந்தனைகளும்");
  const [termsTitleEn, setTermsTitleEn] = React.useState("Terms & Conditions");
  const [termsSubtitleTa, setTermsSubtitleTa] = React.useState(
    "மேதகு களஞ்சியம் புத்தக நிலையத்தின் சேவை விதிகள், அஞ்சல் கொள்கை மற்றும் நூல்கள் விநியோக விதிமுறைகள்."
  );
  const [termsSubtitleEn, setTermsSubtitleEn] = React.useState(
    "Standard policies governing book acquisition, shipping timelines, packaging, and replacement guarantees."
  );
  const [termsContentTa, setTermsContentTa] = React.useState("");
  const [termsContentEn, setTermsContentEn] = React.useState("");

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Fetch live settings on mount
  React.useEffect(() => {
    async function loadSettings() {
      try {
        const res = await fetch("/api/admin/settings");
        if (res.ok) {
          const data = await res.json();
          const g = data.settings?.general || {};
          const s = data.settings?.shipping || {};
          const tm = data.settings?.terms || {};

          if (g.site_name_en || g.site_name) setStoreName(g.site_name_en || g.site_name);
          if (g.site_name_ta) setStoreNameTa(g.site_name_ta);
          if (g.contact_phone) setPhone(g.contact_phone);
          if (g.alt_phone) setAltPhone(g.alt_phone);
          if (g.udyam_id) setUdyamId(g.udyam_id);
          if (g.upi_id) setUpiId(g.upi_id);

          if (s.standard_shipping_fee !== undefined) setTnShippingFee(Number(s.standard_shipping_fee));
          if (s.other_india_shipping_fee !== undefined) setOtherShippingFee(Number(s.other_india_shipping_fee));
          if (s.free_shipping_threshold !== undefined) setFreeShippingThreshold(Number(s.free_shipping_threshold));
          if (s.deliverable_pincodes_mode) setPincodeMode(s.deliverable_pincodes_mode);
          if (s.deliverable_pincodes_note) setPincodeNote(s.deliverable_pincodes_note);
          if (s.deliverable_pincodes_note_ta) setPincodeNoteTa(s.deliverable_pincodes_note_ta);

          if (tm.title_ta) setTermsTitleTa(tm.title_ta);
          if (tm.title_en) setTermsTitleEn(tm.title_en);
          if (tm.subtitle_ta) setTermsSubtitleTa(tm.subtitle_ta);
          if (tm.subtitle_en) setTermsSubtitleEn(tm.subtitle_en);
          if (tm.content_ta !== undefined) setTermsContentTa(tm.content_ta || "");
          if (tm.content_en !== undefined) setTermsContentEn(tm.content_en || "");
        }
      } catch (err) {
        console.warn("Could not load live settings, using defaults:", err);
      }
    }
    loadSettings();
    fetch("/api/admin/security", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((sec) => {
        if (sec?.quota) setQuotaStatus(sec.quota);
        if (Array.isArray(sec?.events)) setAuthEvents(sec.events);
      })
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveStatus(null);

    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          general: {
            site_name: storeNameTa || storeName,
            site_name_en: storeName,
            site_name_ta: storeNameTa,
            contact_phone: phone,
            alt_phone: altPhone,
            whatsapp_number: phone.replace(/\D/g, ""),
            udyam_id: udyamId,
            upi_id: upiId,
            support_email: "contact@methagukalanjiyam.in",
          },
          shipping: {
            standard_shipping_fee: Number(tnShippingFee),
            other_india_shipping_fee: Number(otherShippingFee),
            free_shipping_threshold: Number(freeShippingThreshold),
            default_courier: "st_courier",
            deliverable_pincodes_mode: pincodeMode,
            deliverable_pincodes_note: pincodeNote,
            deliverable_pincodes_note_ta: pincodeNoteTa,
          },
          terms: {
            title_ta: termsTitleTa.trim() || "விதிமுறைகளும் நிபந்தனைகளும்",
            title_en: termsTitleEn.trim() || "Terms & Conditions",
            subtitle_ta: termsSubtitleTa.trim(),
            subtitle_en: termsSubtitleEn.trim(),
            content_ta: termsContentTa,
            content_en: termsContentEn,
          },
        }),
      });

      if (res.ok) {
        setSaveStatus({
          type: "success",
          message: "Settings and Terms & Conditions saved successfully to database.",
        });
        showToast("Settings saved successfully to database!");
      } else {
        setSaveStatus({
          type: "error",
          message: "Error updating settings in database. Please check all fields.",
        });
        showToast("Error updating settings in database");
      }
    } catch {
      setSaveStatus({
        type: "error",
        message: "Network error saving settings. Please try again.",
      });
      showToast("Network error saving settings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Toast */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border border-gray-700 animate-in fade-in slide-in-from-bottom-3 duration-300">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold">{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-gray-900">
          Store & Platform Settings
        </h2>
        <p className="text-xs text-gray-500 mt-1">
          Store identity, WhatsApp routing numbers, shipping rate controls, and backend infrastructure status
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Section 1: Store Identity */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-gray-100 pb-3">
            <ShieldCheck className="h-5 w-5 text-[#0A6847]" />
            <h3 className="font-bold text-base text-gray-900">
              Store Profile & Identity
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Store Name (English)
              </label>
              <input
                type="text"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700 font-tamil">
                அங்காடி பெயர் (Store Name in Tamil)
              </label>
              <input
                type="text"
                value={storeNameTa}
                onChange={(e) => setStoreNameTa(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-tamil text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Udyam MSME Registration
              </label>
              <input
                type="text"
                value={udyamId}
                onChange={(e) => setUdyamId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>
          </div>
        </div>

        {/* Section 2: WhatsApp Hotline & Ordering */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-gray-100 pb-3">
            <Phone className="h-5 w-5 text-[#0A6847]" />
            <h3 className="font-bold text-base text-gray-900">
              WhatsApp Dispatch & Helpline
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Primary Ordering Phone (WhatsApp)
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
              <span className="text-[10px] text-gray-400">
                Linked to all public store order buttons and alerts
              </span>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Secondary Support Line
              </label>
              <input
                type="text"
                value={altPhone}
                onChange={(e) => setAltPhone(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Shipping Rates & Deliverable Pincodes Matrix */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-gray-100 pb-3">
            <Truck className="h-5 w-5 text-[#0A6847]" />
            <h3 className="font-bold text-base text-gray-900">
              Shipping Charges & Deliverable Pincodes Matrix
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Tamil Nadu Postal Rate (₹)
              </label>
              <input
                type="number"
                value={tnShippingFee}
                onChange={(e) => setTnShippingFee(Number(e.target.value))}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
              <span className="text-[10px] text-gray-400">ST Courier / Speed Post (2-3 days)</span>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Rest of India Rate (₹)
              </label>
              <input
                type="number"
                value={otherShippingFee}
                onChange={(e) => setOtherShippingFee(Number(e.target.value))}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
              <span className="text-[10px] text-gray-400">India Post Speed Post (4-6 days)</span>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-gray-700">
                Free Shipping Threshold (₹)
              </label>
              <input
                type="number"
                value={freeShippingThreshold}
                onChange={(e) => setFreeShippingThreshold(Number(e.target.value))}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
              <span className="text-[10px] text-gray-400">Orders above this amount get free shipping</span>
            </div>
          </div>

          {/* Deliverable Pincodes Selector */}
          <div className="space-y-2 pt-2 border-t border-gray-100">
            <label className="text-xs font-bold text-gray-700 block">
              Deliverable Pincodes Coverage
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label
                onClick={() => setPincodeMode("all_india")}
                className={`p-3.5 rounded-xl border text-xs cursor-pointer flex items-start gap-2.5 transition-all ${
                  pincodeMode === "all_india"
                    ? "border-[#0A6847] bg-emerald-50/50 text-gray-900 ring-1 ring-[#0A6847]"
                    : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                }`}
              >
                <input
                  type="radio"
                  name="pincodeMode"
                  checked={pincodeMode === "all_india"}
                  onChange={() => setPincodeMode("all_india")}
                  className="mt-0.5 text-[#0A6847]"
                />
                <div>
                  <span className="font-bold block">All-India Speed Post</span>
                  <span className="text-[11px] text-gray-500">
                    Direct India Post Speed Post delivery to all 19,100+ postal PIN codes
                  </span>
                </div>
              </label>

              <label
                onClick={() => setPincodeMode("south_india")}
                className={`p-3.5 rounded-xl border text-xs cursor-pointer flex items-start gap-2.5 transition-all ${
                  pincodeMode === "south_india"
                    ? "border-[#0A6847] bg-emerald-50/50 text-gray-900 ring-1 ring-[#0A6847]"
                    : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                }`}
              >
                <input
                  type="radio"
                  name="pincodeMode"
                  checked={pincodeMode === "south_india"}
                  onChange={() => setPincodeMode("south_india")}
                  className="mt-0.5 text-[#0A6847]"
                />
                <div>
                  <span className="font-bold block">South India Hubs (ST Courier)</span>
                  <span className="text-[11px] text-gray-500">
                    Tamil Nadu, Puducherry, Kerala, Karnataka, Andhra & Telangana
                  </span>
                </div>
              </label>
            </div>

            <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-gray-600 block mb-1">
                  Dispatch & SLA Policy Note (English)
                </label>
                <textarea
                  rows={2}
                  value={pincodeNote}
                  onChange={(e) => setPincodeNote(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-gray-600 font-tamil block mb-1">
                  அஞ்சல் விநியோகக் குறிப்பு (Policy Note in Tamil)
                </label>
                <textarea
                  rows={2}
                  value={pincodeNoteTa}
                  onChange={(e) => setPincodeNoteTa(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-tamil text-gray-900 resize-none focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Section 4: Live Connected Database Status */}
        <div className="bg-white rounded-2xl p-6 border border-emerald-200 bg-emerald-50/40 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Server className="h-5 w-5 text-emerald-700" />
              <h3 className="font-bold text-base text-gray-900">
                Live Database Connected
              </h3>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-bold font-mono">
              Live & Synchronized
            </span>
          </div>

          <p className="text-xs text-gray-600 leading-relaxed">
            All settings are directly bound to Supabase PostgreSQL (public.site_settings). Updates saved here immediately reflect on live cart calculations, postal fee slabs, and customer receipts.
          </p>
        </div>

        {/* Section 5: ERPNext Enterprise Synchronization */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <div className="flex items-center gap-2">
              <Server className="h-5 w-5 text-[#0A6847]" />
              <h3 className="font-bold text-base text-gray-900">
                ERPNext & Frappe Synchronization
              </h3>
            </div>
            <Link
              href="/admin/erp"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold transition-colors cursor-pointer"
            >
              <span>Manage ERP Sync</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <p className="text-xs text-gray-600 leading-relaxed">
            Direct REST integration configured via server <code className="font-mono text-[11px] bg-gray-100 px-1.5 py-0.5 rounded text-gray-900">ERP_URL</code>. Automatically mirrors customer profiles, sales invoices, stock levels, and order dispatches with zero-loss outbox queueing.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div className="text-[11px] text-gray-400 font-medium">ERP Host</div>
              <div className="font-mono font-bold text-gray-900 mt-0.5 truncate">Configured via ERP_URL</div>
            </div>
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div className="text-[11px] text-gray-400 font-medium">API Key</div>
              <div className="font-mono font-bold text-gray-900 mt-0.5 truncate">Configured via ERP_API_KEY</div>
            </div>
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <div className="text-[11px] text-gray-400 font-medium">Outbox Mode</div>
              <div className="font-bold text-emerald-700 mt-0.5">Offline-Resilient Buffer</div>
            </div>
          </div>
        </div>

        {/* Section 6A: Resend Quota Guard & Customer Password Reset Recovery */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <div>
              <h3 className="font-bold text-base text-gray-900">
                Email Quota Circuit Breaker &amp; Customer Reset Recovery
              </h3>
              <p className="text-xs text-gray-500">
                Resend Free Plan budget (100/day UTC, 3,000/month, {quotaStatus?.criticalReserve ?? 15} CRITICAL reserve) and admin-assisted D2 password resets.
              </p>
            </div>
            {quotaStatus && (
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold font-mono ${
                  quotaStatus.alertLevel === "critical_90"
                    ? "bg-rose-100 text-rose-800 border border-rose-300"
                    : quotaStatus.alertLevel === "warn_70"
                      ? "bg-amber-100 text-amber-800 border border-amber-300"
                      : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                }`}
              >
                {quotaStatus.dailyUsed}/{quotaStatus.dailyCap} today • {quotaStatus.monthlyUsed}/{quotaStatus.monthlyCap} month
              </span>
            )}
          </div>

          {quotaStatus && quotaStatus.alertLevel !== "ok" && (
            <div
              role="alert"
              className={`p-3 rounded-xl text-xs font-semibold border ${
                quotaStatus.alertLevel === "critical_90"
                  ? "bg-rose-50 border-rose-200 text-rose-900"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}
            >
              {quotaStatus.alertLevel === "critical_90"
                ? "CRITICAL QUOTA (>=90%): Non-critical emails throttled; remaining slots reserved for Admin OTP & paid order receipts."
                : "QUOTA WARNING (>=70%): Tightened public signup/forgot-password limits active automatically."}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end bg-gray-50 p-4 rounded-xl border border-gray-200">
            <div className="sm:col-span-1">
              <label htmlFor="recovery-email" className="text-[11px] font-bold text-gray-700 block mb-1">
                Customer Email (D2 Lockout Recovery)
              </label>
              <input
                id="recovery-email"
                type="email"
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                placeholder="customer@example.com"
                className="w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs text-gray-900 min-h-[38px]"
              />
            </div>
            <button
              type="button"
              disabled={recoveryBusy || !recoveryEmail.trim()}
              onClick={async () => {
                setRecoveryBusy(true);
                setRecoveryResult(null);
                try {
                  const res = await fetch("/api/admin/security", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "clear_reset_counter", email: recoveryEmail.trim() }),
                  });
                  const data = await res.json().catch(() => ({}));
                  setRecoveryResult(data.message || data.error || "Done");
                } finally {
                  setRecoveryBusy(false);
                }
              }}
              className="px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-100 text-gray-800 text-xs font-bold cursor-pointer min-h-[38px] disabled:opacity-50"
            >
              Clear 7-Day Reset Counter
            </button>
            <button
              type="button"
              disabled={recoveryBusy || !recoveryEmail.trim()}
              onClick={async () => {
                setRecoveryBusy(true);
                setRecoveryResult(null);
                try {
                  const res = await fetch("/api/admin/security", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "send_admin_reset_link", email: recoveryEmail.trim() }),
                  });
                  const data = await res.json().catch(() => ({}));
                  setRecoveryResult(data.message || data.error || "Done");
                } finally {
                  setRecoveryBusy(false);
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-[#0A6847] hover:bg-[#085036] text-white text-xs font-bold cursor-pointer min-h-[38px] disabled:opacity-50"
            >
              Send Admin Reset Link (CRITICAL)
            </button>
          </div>

          {recoveryResult && (
            <p className="text-xs font-semibold text-[#0A6847]">{recoveryResult}</p>
          )}

          {authEvents.length > 0 && (
            <div className="pt-2">
              <p className="text-[11px] font-bold text-gray-600 mb-2">Recent Auth Events (Last 20)</p>
              <div className="max-h-44 overflow-y-auto border border-gray-200 rounded-xl divide-y divide-gray-100 text-[11px]">
                {authEvents.map((ev) => (
                  <div key={ev.id} className="px-3 py-1.5 flex items-center justify-between gap-2 bg-white">
                    <span className="font-mono font-bold text-gray-800">{ev.event_type}</span>
                    <span className="text-gray-600 truncate max-w-[200px]">{ev.email || "—"}</span>
                    <span className="text-gray-400 font-mono">{ev.ip_address || "—"}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Section 6: Two-Factor Authentication Backup Recovery Codes */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-[#0A6847]" />
              <div>
                <h3 className="font-bold text-base text-gray-900">
                  Admin 2FA Backup Recovery Codes
                </h3>
                <p className="text-xs text-gray-500">
                  8 single-use hashed recovery codes for emergency admin login when Resend email is unavailable.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await fetch("/api/auth/admin/backup-codes", { cache: "no-store" });
                    if (res.ok) {
                      const data = await res.json();
                      setBackupCount(Number(data.remainingCount ?? 0));
                    }
                  } catch {}
                }}
                className="px-3 py-1.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer min-h-[38px]"
              >
                {backupCount === null ? "Check Active Count" : `Unused Codes: ${backupCount}`}
              </button>
              <button
                type="button"
                disabled={generatingBackup}
                onClick={async () => {
                  setGeneratingBackup(true);
                  try {
                    const res = await fetch("/api/auth/admin/backup-codes", { method: "POST" });
                    const data = await res.json();
                    if (res.ok && Array.isArray(data.codes)) {
                      setGeneratedBackupCodes(data.codes);
                      setBackupCount(data.codes.length);
                      showToast("8 single-use backup codes generated");
                    } else {
                      showToast(data.error || "Failed to generate backup codes");
                    }
                  } catch {
                    showToast("Network error generating backup codes");
                  } finally {
                    setGeneratingBackup(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0A6847] hover:bg-[#085036] disabled:opacity-60 text-white text-xs font-bold cursor-pointer min-h-[38px]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${generatingBackup ? "animate-spin" : ""}`} />
                <span>Generate 8 New Backup Codes</span>
              </button>
            </div>
          </div>

          {generatedBackupCodes.length > 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-amber-950">
                  Save these 8 codes in a password manager now — they are only shown once and replace all prior unused codes.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(generatedBackupCodes.join("\n"));
                      setCopiedBackup(true);
                      setTimeout(() => setCopiedBackup(false), 2000);
                    } catch {}
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-950 text-xs font-bold cursor-pointer"
                >
                  {copiedBackup ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedBackup ? "Copied" : "Copy All"}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {generatedBackupCodes.map((code, i) => (
                  <div
                    key={i}
                    className="px-3 py-2 rounded-lg bg-white border border-amber-200 font-mono text-xs font-bold text-gray-900 text-center tracking-wider"
                  >
                    {code}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Section 7: Editable Terms & Conditions */}
        <div className="bg-white rounded-2xl p-6 border border-gray-200 shadow-sm space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <div>
              <h3 className="font-bold text-base text-gray-900 font-tamil">
                Terms &amp; Conditions (விதிமுறைகள் &amp; நிபந்தனைகள்)
              </h3>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Leave content blank to use the default structured policy, or enter custom text to publish on /terms.
              </p>
            </div>
            <Link
              href="/terms"
              target="_blank"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold transition-colors shrink-0"
            >
              <span>Preview /terms</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold text-gray-600 font-tamil block mb-1">
                தலைப்பு (Title in Tamil)
              </label>
              <input
                type="text"
                value={termsTitleTa}
                onChange={(e) => setTermsTitleTa(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-tamil text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-gray-600 block mb-1">
                Title (English)
              </label>
              <input
                type="text"
                value={termsTitleEn}
                onChange={(e) => setTermsTitleEn(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-gray-600 font-tamil block mb-1">
                துணைத் தலைப்பு (Subtitle in Tamil)
              </label>
              <input
                type="text"
                value={termsSubtitleTa}
                onChange={(e) => setTermsSubtitleTa(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-tamil text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-gray-600 block mb-1">
                Subtitle (English)
              </label>
              <input
                type="text"
                value={termsSubtitleEn}
                onChange={(e) => setTermsSubtitleEn(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30 min-h-[40px]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-gray-600 font-tamil block mb-1">
                விதிமுறைகள் உள்ளடக்கம் (Content in Tamil)
              </label>
              <textarea
                rows={6}
                value={termsContentTa}
                onChange={(e) => setTermsContentTa(e.target.value)}
                placeholder="விருப்பமான தமிழ் விதிமுறைகள் உள்ளடக்கத்தை இங்கே உள்ளிடவும்..."
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs font-tamil text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-gray-600 block mb-1">
                Terms Content (English)
              </label>
              <textarea
                rows={6}
                value={termsContentEn}
                onChange={(e) => setTermsContentEn(e.target.value)}
                placeholder="Enter custom English Terms & Conditions content here..."
                className="w-full px-3.5 py-2 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/30"
              />
            </div>
          </div>
        </div>

        {/* Inline Save Status Banner */}
        {saveStatus && (
          <div
            role="status"
            className={`p-4 rounded-2xl border flex items-center gap-3 text-xs font-semibold ${
              saveStatus.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            <CheckCircle2
              className={`h-4 w-4 shrink-0 ${
                saveStatus.type === "success" ? "text-emerald-600" : "text-rose-600"
              }`}
            />
            <span>{saveStatus.message}</span>
          </div>
        )}

        {/* Submit */}
        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#0A6847] hover:bg-[#085036] text-white text-xs font-bold shadow-sm transition-all active:scale-95 cursor-pointer min-h-[44px]"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? "Saving..." : "Save Platform Settings"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
