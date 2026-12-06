import { Resend } from "resend";
import { formatINR } from "@/lib/utils";
import { createAdminClient } from "@/lib/supabase/admin";

export type EmailPriority = "CRITICAL" | "NORMAL" | "LOW";

export interface EmailSendPayload {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailTransport {
  send(payload: EmailSendPayload): Promise<{ data?: { id?: string } | null; error?: { message: string } | null }>;
}

let customEmailTransportForTests: EmailTransport | null = null;

// Process-level fallback counters (used in offline dev/tests or pre-migration DB)
const memQuota = {
  dayKey: "",
  monthKey: "",
  dailyUsed: 0,
  monthlyUsed: 0,
};

export function _setEmailTransportForTests(transport: EmailTransport | null): void {
  customEmailTransportForTests = transport;
}

export function _resetEmailQuotaForTests(): void {
  memQuota.dayKey = "";
  memQuota.monthKey = "";
  memQuota.dailyUsed = 0;
  memQuota.monthlyUsed = 0;
}

function getResendTransport(): EmailTransport | null {
  if (customEmailTransportForTests) {
    return customEmailTransportForTests;
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || apiKey.includes("placeholder") || apiKey === "mock") {
    return null;
  }
  const resend = new Resend(apiKey);
  return {
    async send(payload) {
      return await resend.emails.send(payload);
    },
  };
}

const DEFAULT_FROM =
  process.env.RESEND_FROM_EMAIL || "Methagu Kalanjiyam <onboarding@resend.dev>";

export interface EmailResult {
  success: boolean;
  id?: string;
  simulated?: boolean;
  skippedReason?: string;
  error?: string;
}

export interface EmailQuotaStatus {
  dailyUsed: number;
  dailyCap: number;
  monthlyUsed: number;
  monthlyCap: number;
  criticalReserve: number;
  alertLevel: "ok" | "warn_70" | "critical_90";
  tightenFactor: number;
}

function getQuotaLimits() {
  const dailyCap = Math.max(10, Number(process.env.RESEND_DAILY_CAP || 100) || 100);
  const monthlyCap = Math.max(100, Number(process.env.RESEND_MONTHLY_CAP || 3000) || 3000);
  const criticalReserve = Math.max(
    1,
    Math.min(Math.floor(dailyCap * 0.5), Number(process.env.RESEND_CRITICAL_RESERVE || 15) || 15)
  );
  return { dailyCap, monthlyCap, criticalReserve };
}

function getPeriodKeys(now = new Date()): { dayKey: string; monthKey: string } {
  const iso = now.toISOString();
  return {
    dayKey: iso.slice(0, 10),
    monthKey: iso.slice(0, 7),
  };
}

function isPlaceholderSupabase(): boolean {
  return (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL.includes("placeholder") ||
    !process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY.includes("placeholder")
  );
}

function syncMemoryPeriodKeys(dayKey: string, monthKey: string) {
  if (memQuota.dayKey !== dayKey) {
    memQuota.dayKey = dayKey;
    memQuota.dailyUsed = 0;
  }
  if (memQuota.monthKey !== monthKey) {
    memQuota.monthKey = monthKey;
    memQuota.monthlyUsed = 0;
  }
}

async function consumeQuotaSlot(
  priority: EmailPriority
): Promise<{ allowed: boolean; dailyUsed: number; monthlyUsed: number; reason?: string }> {
  const { dailyCap, monthlyCap, criticalReserve } = getQuotaLimits();
  const { dayKey, monthKey } = getPeriodKeys();

  if (process.env.EMAIL_QUOTA_GUARD === "off") {
    return { allowed: true, dailyUsed: memQuota.dailyUsed, monthlyUsed: memQuota.monthlyUsed };
  }

  // Use DB atomic counter when live Supabase + migration 038 are available and no test transport is mounted
  if (!customEmailTransportForTests && !isPlaceholderSupabase()) {
    try {
      const adminSupabase = createAdminClient();
      const { data, error } = await adminSupabase.rpc("consume_email_quota", {
        p_day_key: dayKey,
        p_month_key: monthKey,
        p_priority: priority,
        p_daily_cap: dailyCap,
        p_monthly_cap: monthlyCap,
        p_critical_reserve: criticalReserve,
      });
      const row = Array.isArray(data) ? data[0] : data;
      if (!error && row && typeof row.allowed === "boolean") {
        return {
          allowed: row.allowed,
          dailyUsed: Number(row.daily_used ?? 0),
          monthlyUsed: Number(row.monthly_used ?? 0),
          reason: row.reason || undefined,
        };
      }
    } catch {
      // Fall through to atomic single-thread JS fallback
    }
  }

  syncMemoryPeriodKeys(dayKey, monthKey);
  const effDaily =
    priority === "CRITICAL"
      ? dailyCap
      : priority === "LOW"
      ? Math.max(0, Math.floor((dailyCap - criticalReserve) * 0.85))
      : Math.max(0, dailyCap - criticalReserve);

  const effMonthly =
    priority === "CRITICAL"
      ? monthlyCap
      : priority === "LOW"
      ? Math.max(0, Math.floor((monthlyCap - criticalReserve * 10) * 0.85))
      : Math.max(0, monthlyCap - criticalReserve * 10);

  if (memQuota.dailyUsed >= effDaily || memQuota.monthlyUsed >= effMonthly) {
    return {
      allowed: false,
      dailyUsed: memQuota.dailyUsed,
      monthlyUsed: memQuota.monthlyUsed,
      reason: priority === "CRITICAL" ? "hard_cap_reached" : "quota_exhausted",
    };
  }

  memQuota.dailyUsed += 1;
  memQuota.monthlyUsed += 1;
  return { allowed: true, dailyUsed: memQuota.dailyUsed, monthlyUsed: memQuota.monthlyUsed };
}

export async function getEmailQuotaStatus(): Promise<EmailQuotaStatus> {
  const { dailyCap, monthlyCap, criticalReserve } = getQuotaLimits();
  const { dayKey, monthKey } = getPeriodKeys();
  let dailyUsed = 0;
  let monthlyUsed = 0;

  if (!customEmailTransportForTests && !isPlaceholderSupabase()) {
    try {
      const adminSupabase = createAdminClient();
      const { data } = await adminSupabase
        .from("email_usage_counters")
        .select("period_type, sent_count")
        .in("period_key", [dayKey, monthKey]);
      if (Array.isArray(data)) {
        for (const r of data as Array<{ period_type: string; sent_count: number }>) {
          if (r.period_type === "daily") dailyUsed = Number(r.sent_count || 0);
          if (r.period_type === "monthly") monthlyUsed = Number(r.sent_count || 0);
        }
      }
    } catch {
      syncMemoryPeriodKeys(dayKey, monthKey);
      dailyUsed = memQuota.dailyUsed;
      monthlyUsed = memQuota.monthlyUsed;
    }
  } else {
    syncMemoryPeriodKeys(dayKey, monthKey);
    dailyUsed = memQuota.dailyUsed;
    monthlyUsed = memQuota.monthlyUsed;
  }

  const dailyPct = dailyUsed / dailyCap;
  const monthlyPct = monthlyUsed / monthlyCap;
  const maxPct = Math.max(dailyPct, monthlyPct);
  const alertLevel: EmailQuotaStatus["alertLevel"] =
    maxPct >= 0.9 ? "critical_90" : maxPct >= 0.7 ? "warn_70" : "ok";

  return {
    dailyUsed,
    dailyCap,
    monthlyUsed,
    monthlyCap,
    criticalReserve,
    alertLevel,
    tightenFactor: alertLevel === "critical_90" ? 0.25 : alertLevel === "warn_70" ? 0.5 : 1,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Unified server email gateway enforcing Resend free-tier quotas, priority reservation,
 * and plain-text fallback. ALL application emails MUST route through sendEmail().
 */
export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  priority?: EmailPriority;
  tag?: string;
}): Promise<EmailResult> {
  const { to, subject, html, text, priority = "NORMAL", tag = "general" } = params;
  const quota = await consumeQuotaSlot(priority);

  if (!quota.allowed) {
    console.warn(`[sendEmail] Quota guard blocked ${priority} (${tag}) email.`);
    return {
      success: false,
      skippedReason: quota.reason || "quota_exhausted",
      error: "Email service temporarily paused due to quota protection.",
    };
  }

  const transport = getResendTransport();
  if (!transport) {
    return { success: true, simulated: true, id: `mock-${tag}-${Date.now()}` };
  }

  try {
    const { data, error } = await transport.send({
      from: DEFAULT_FROM,
      to,
      subject,
      html,
      text,
    });

    if (error) {
      console.error(`Resend error (${tag}):`, error.message);
      return { success: false, error: error.message };
    }

    return { success: true, id: data?.id };
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string };
    console.error(`Resend exception (${tag}):`, err?.message || "unknown error");
    return { success: false, error: err?.message || "Failed to dispatch email" };
  }
}

export async function sendAdminOtpEmail(params: {
  to: string;
  otpCode: string;
  expiresInMinutes?: number;
}): Promise<EmailResult> {
  const { to, otpCode, expiresInMinutes = 10 } = params;
  const subject = "🔒 Your Admin Verification Code — Methagu Kalanjiyam";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0;">மேதகு களஞ்சியம் • METHAGU KALANJIYAM</h1>
        <p style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #78716c; margin-top: 4px;">Security Administration Gate</p>
      </div>
      <div style="background-color: #ffffff; padding: 28px; border-radius: 8px; border: 1px solid #e7e5e4; text-align: center;">
        <p style="font-size: 14px; color: #44403c; margin-top: 0;">Administrator two-step verification code:</p>
        <div style="margin: 24px 0; padding: 16px; background-color: #f5f5f4; border-radius: 8px; display: inline-block; letter-spacing: 8px; font-size: 32px; font-weight: 800; font-family: monospace; color: #0A6847; border: 1px dashed #0A6847;">
          ${escapeHtml(otpCode)}
        </div>
        <p style="font-size: 12px; color: #78716c; margin-bottom: 0;">Expires in <strong>${expiresInMinutes} minutes</strong> (single use).</p>
      </div>
    </div>
  `;
  const text = `METHAGU KALANJIYAM — Admin OTP: ${otpCode} (valid ${expiresInMinutes} minutes, single use).`;

  return sendEmail({ to, subject, html, text, priority: "CRITICAL", tag: "admin_otp" });
}

export async function sendVerificationEmail(params: {
  to: string;
  name?: string;
  verifyUrl: string;
}): Promise<EmailResult> {
  const { to, name, verifyUrl } = params;
  const safeName = escapeHtml(name || "வாசகரே");
  const safeUrl = escapeHtml(verifyUrl);
  const subject = "உங்கள் களஞ்சிய கணக்கை உறுதிப்படுத்தவும் — Verify Email | மேதகு களஞ்சியம்";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0;">மேதகு களஞ்சியம்</h1>
        <p style="font-size: 12px; color: #78716c; margin-top: 4px;">Methagu Kalanjiyam Reader Account Verification</p>
      </div>
      <div style="background-color: #ffffff; padding: 28px; border-radius: 8px; border: 1px solid #e7e5e4;">
        <p style="font-size: 14px; margin-top: 0;">வணக்கம் ${safeName},</p>
        <p style="font-size: 14px; color: #44403c; line-height: 1.6;">உங்கள் கணக்கை உறுதிப்படுத்த கீழே உள்ள பொத்தானை அழுத்தவும் (24 மணி நேரம் செல்லுபடியாகும்).</p>
        <p style="font-size: 13px; color: #57534e; line-height: 1.5;">Please verify your email address before signing in and placing book orders:</p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${safeUrl}" style="background-color: #0A6847; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 700; display: inline-block;">மின்னஞ்சலை உறுதிப்படுத்துக / Verify Email</a>
        </div>
      </div>
    </div>
  `;
  const text = `மேதகு களஞ்சியம் — Email Verification\nவணக்கம் ${name || "வாசகரே"},\nVerify your email: ${verifyUrl}`;

  return sendEmail({ to, subject, html, text, priority: "NORMAL", tag: "verify_email" });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  resetUrl: string;
  expiresInMinutes?: number;
  priority?: EmailPriority;
}): Promise<EmailResult> {
  const { to, resetUrl, expiresInMinutes = 30, priority = "NORMAL" } = params;
  const safeUrl = escapeHtml(resetUrl);
  const subject = "கடவுச்சொல் மாற்றம் — Reset Password | மேதகு களஞ்சியம்";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 20px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0;">மேதகு களஞ்சியம்</h1>
        <p style="font-size: 12px; color: #78716c; margin-top: 4px;">Password Reset Request</p>
      </div>
      <div style="background-color: #ffffff; padding: 24px; border-radius: 8px; border: 1px solid #e7e5e4;">
        <p style="font-size: 14px; color: #44403c; line-height: 1.6; margin-top: 0;">
          உங்கள் கடவுச்சொல்லை மாற்ற கீழே உள்ள இணைப்பை அழுத்தவும். இந்த இணைப்பு <strong>${expiresInMinutes} நிமிடங்களுக்கு</strong> மட்டுமே செல்லுபடியாகும்.
        </p>
        <p style="font-size: 13px; color: #57534e;">Click below to reset your password (expires in ${expiresInMinutes} minutes, single use):</p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${safeUrl}" style="background-color: #0A6847; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 700; display: inline-block;">கடவுச்சொல் மாற்று / Reset Password</a>
        </div>
        <p style="font-size: 11px; color: #78716c; margin-bottom: 0;">If you did not request this, safely ignore this email.</p>
      </div>
    </div>
  `;
  const text = `Methagu Kalanjiyam — Reset Password (expires in ${expiresInMinutes} min): ${resetUrl}`;

  return sendEmail({ to, subject, html, text, priority, tag: "password_reset" });
}

export async function sendAlreadyRegisteredEmail(params: {
  to: string;
  loginUrl: string;
}): Promise<EmailResult> {
  // Quota protection: by default skip emailing already-verified owners on duplicate signups to prevent signup-bombing
  if (process.env.RESEND_SEND_DUP_NOTICE !== "true") {
    return { success: true, skippedReason: "dup_notice_suppressed_for_quota" };
  }
  const { to, loginUrl } = params;
  const subject = "களஞ்சிய வாசகர் கணக்கு அறிவிப்பு — Account Notice";
  const html = `<p>An account already exists for ${escapeHtml(to)}. <a href="${escapeHtml(loginUrl)}">Sign In</a></p>`;
  const text = `An account already exists for ${to}. Sign In: ${loginUrl}`;
  return sendEmail({ to, subject, html, text, priority: "LOW", tag: "already_registered" });
}

export interface OrderConfirmationEmailItem {
  title: string;
  quantity: number;
  price: number;
  line_total?: number;
}

export async function sendOrderConfirmationEmail(params: {
  to: string;
  customerName?: string | null;
  orderNumber: string;
  totalAmount: number;
  items: readonly OrderConfirmationEmailItem[];
  trackingUrl: string;
  invoiceUrl?: string | null;
}): Promise<EmailResult> {
  const { to, customerName, orderNumber, totalAmount, items, trackingUrl, invoiceUrl } = params;
  const safeName = escapeHtml((customerName || "வாசகர் / Reader").trim());
  const safeOrderNumber = escapeHtml(orderNumber);
  const safeTrackingUrl = escapeHtml(trackingUrl);
  const totalFormatted = formatINR(totalAmount);

  const itemsHtml = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const lineTotal = Number(item.line_total ?? Number(item.price || 0) * qty);
      return `<li style="margin: 6px 0; color: #44403c; font-size: 13px;"><strong>${escapeHtml(item.title)}</strong> × ${qty} — ${escapeHtml(formatINR(lineTotal))}</li>`;
    })
    .join("");

  const itemsText = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const lineTotal = Number(item.line_total ?? Number(item.price || 0) * qty);
      return `• ${item.title} x${qty} — ${formatINR(lineTotal)}`;
    })
    .join("\n");

  const subject = `மேதகு களஞ்சியம் — ஆர்டர் உறுதி (${orderNumber}) | Order Confirmed`;
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 20px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0;">மேதகு களஞ்சியம்</h1>
        <p style="font-size: 12px; color: #57534e; margin: 4px 0 0 0;">Methagu Kalanjiyam — Order Confirmation</p>
      </div>
      <div style="background-color: #ffffff; padding: 24px; border-radius: 8px; border: 1px solid #e7e5e4;">
        <p style="font-size: 14px; margin-top: 0;">வணக்கம் ${safeName},</p>
        <p style="font-size: 14px; color: #44403c; line-height: 1.6;">
          உங்கள் ஆர்டர் <strong>${safeOrderNumber}</strong> உறுதி செய்யப்பட்டது (மொத்தத் தொகை: <strong>${escapeHtml(totalFormatted)}</strong>).
          <br />Your order <strong>${safeOrderNumber}</strong> has been confirmed.
        </p>
        <ul style="padding-left: 18px; margin: 16px 0;">${itemsHtml}</ul>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${safeTrackingUrl}" style="background-color: #0A6847; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 700; display: inline-block;">ஆர்டர் ரசீது & அஞ்சல் கண்காணிப்பு / Track Order</a>
          ${
            invoiceUrl
              ? `<a href="${escapeHtml(invoiceUrl)}" style="background-color: #1c1917; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-size: 13px; font-weight: 700; display: inline-block; margin-left: 8px;">ரசீது PDF / Download Invoice</a>`
              : ""
          }
        </div>
      </div>
    </div>
  `;
  const text = `மேதகு களஞ்சியம் — ஆர்டர் உறுதி (${orderNumber})\nமொத்தத் தொகை / Total Paid: ${totalFormatted}\n${itemsText}\nTracking: ${trackingUrl}`;

  return sendEmail({ to, subject, html, text, priority: "CRITICAL", tag: "order_confirmation" });
}

export async function sendOrderLifecycleEmail(params: {
  to: string;
  orderNumber: string;
  event: "shipped" | "delivered" | "refund_processed";
  trackingNumber?: string | null;
  courierName?: string | null;
  refundAmount?: number | null;
  trackingUrl?: string | null;
}): Promise<EmailResult> {
  const { to, orderNumber, event, trackingNumber, courierName, refundAmount, trackingUrl } = params;
  if (event !== "refund_processed" && process.env.SEND_SHIPPING_EMAILS === "false") {
    return { success: true, skippedReason: "shipping_emails_disabled" };
  }

  const priority: EmailPriority = event === "refund_processed" ? "CRITICAL" : "LOW";
  const safeOrderNumber = escapeHtml(orderNumber);

  const labels = {
    shipped: {
      subject: `மேதகு களஞ்சியம் — ஆர்டர் அனுப்பப்பட்டது (${orderNumber}) | Order Shipped`,
      titleTa: "உங்கள் நூல் அஞ்சலில் அனுப்பப்பட்டது!",
      titleEn: `Order ${safeOrderNumber} has been shipped`,
      detail: trackingNumber
        ? `Courier: ${escapeHtml(courierName || "ST Courier")} | Tracking ID: <strong>${escapeHtml(trackingNumber)}</strong>`
        : "Your parcel has been handed over to our courier partner.",
    },
    delivered: {
      subject: `மேதகு களஞ்சியம் — ஆர்டர் வழங்கப்பட்டது (${orderNumber}) | Order Delivered`,
      titleTa: "உங்கள் ஆர்டர் வெற்றிகரமாக வழங்கப்பட்டது!",
      titleEn: `Order ${safeOrderNumber} has been delivered`,
      detail: "Thank you for preserving Tamil heritage literature with Methagu Kalanjiyam.",
    },
    refund_processed: {
      subject: `மேதகு களஞ்சியம் — பணம் திரும்பப் பெறப்பட்டது (${orderNumber}) | Refund Processed`,
      titleTa: "உங்கள் பணம் திரும்பச் செலுத்தப்பட்டது",
      titleEn: `Refund initiated/processed for ${safeOrderNumber}`,
      detail: refundAmount
        ? `Amount: <strong>${escapeHtml(formatINR(refundAmount))}</strong>. Typically reflects in your bank/UPI account within 5–7 working days.`
        : "Your refund is processed and typically reflects in 5–7 working days.",
    },
  }[event];

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 28px 20px; background: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <h2 style="color: #0A6847; margin: 0 0 8px 0;">${labels.titleTa}</h2>
      <p style="font-size: 14px; font-weight: 700; margin: 0 0 12px 0;">${labels.titleEn}</p>
      <p style="font-size: 13px; color: #44403c; line-height: 1.6;">${labels.detail}</p>
      ${
        trackingUrl
          ? `<p style="margin-top: 18px;"><a href="${escapeHtml(trackingUrl)}" style="background:#0A6847;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:700;">View Order & Tracking</a></p>`
          : ""
      }
    </div>
  `;
  const text = `${labels.titleTa} / ${labels.titleEn} — Order: ${orderNumber}${trackingUrl ? `\n${trackingUrl}` : ""}`;

  return sendEmail({ to, subject: labels.subject, html, text, priority, tag: event });
}
