import { Resend } from "resend";
import { formatINR } from "@/lib/utils";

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

/**
 * Registers a mock transport strictly in tests so no production Resend API call is ever made.
 */
export function _setEmailTransportForTests(transport: EmailTransport | null): void {
  customEmailTransportForTests = transport;
}

/**
 * Resend Email Service Client
 * Runs strictly on the server; RESEND_API_KEY must never be exposed to client bundles.
 */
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
  error?: string;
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
 * Sends a 6-digit Two-Step Verification OTP to an administrator.
 * Never logs the OTP code itself.
 */
export async function sendAdminOtpEmail(params: {
  to: string;
  otpCode: string;
  expiresInMinutes?: number;
}): Promise<EmailResult> {
  const { to, otpCode, expiresInMinutes = 10 } = params;
  const transport = getResendTransport();

  const subject = "🔒 Your Admin Verification Code — Methagu Kalanjiyam";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0; letter-spacing: -0.5px;">
          மேதகு களஞ்சியம் • METHAGU KALANJIYAM
        </h1>
        <p style="font-size: 11px; text-transform: uppercase; letter-spacing: 1.5px; color: #78716c; margin-top: 4px;">
          Security Administration Gate
        </p>
      </div>

      <div style="background-color: #ffffff; padding: 28px; border-radius: 8px; border: 1px solid #e7e5e4; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
        <p style="font-size: 14px; color: #44403c; margin-top: 0;">
          A login attempt to the Archives Administration Console requires your two-step verification code:
        </p>

        <div style="margin: 24px 0; padding: 16px; background-color: #f5f5f4; border-radius: 8px; display: inline-block; letter-spacing: 8px; font-size: 32px; font-weight: 800; font-family: monospace; color: #0A6847; border: 1px dashed #0A6847;">
          ${escapeHtml(otpCode)}
        </div>

        <p style="font-size: 12px; color: #78716c; margin-bottom: 0;">
          This code will expire in <strong>${expiresInMinutes} minutes</strong> and can only be used once.
        </p>
      </div>

      <div style="margin-top: 24px; padding: 12px; font-size: 11px; color: #a8a29e; line-height: 1.5; text-align: center;">
        <p style="margin: 0;">
          ⚠️ <strong>Security Notice:</strong> If you did not initiate this login request, please ignore this email. Your password may be compromised; consider rotating your credentials immediately.
        </p>
        <p style="margin-top: 8px;">
          This is an automated system email. Do not reply to this message.
        </p>
      </div>
    </div>
  `;

  const text = `
METHAGU KALANJIYAM — Security Administration Gate

Your 6-digit Admin Verification Code is: ${otpCode}

This code will expire in ${expiresInMinutes} minutes and can only be used once.

Security Notice: If you did not initiate this login request, please ignore this email. Your password may be compromised.
  `.trim();

  if (!transport) {
    return { success: true, simulated: true, id: `mock-otp-${Date.now()}` };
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
      console.error("Resend sendAdminOtpEmail error:", error.message);
      return { success: false, error: error.message };
    }

    return { success: true, id: data?.id };
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("Resend exception in sendAdminOtpEmail:", err?.message || "unknown error");
    return { success: false, error: err?.message || "Failed to dispatch email" };
  }
}

/**
 * Sends a bilingual email verification link to a newly registered user.
 * Never logs the verification URL or token to console.
 */
export async function sendVerificationEmail(params: {
  to: string;
  name: string;
  verifyUrl: string;
}): Promise<EmailResult> {
  const { to, name, verifyUrl } = params;
  const transport = getResendTransport();
  const safeName = escapeHtml(name || "வாசகரே");
  const safeVerifyUrl = escapeHtml(verifyUrl);

  const subject = "களஞ்சிய வாசகர் கணக்கு சரிபார்ப்பு — Verify your email";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0;">
          மேதகு களஞ்சியம்
        </h1>
        <p style="font-size: 12px; color: #78716c; margin-top: 4px;">
          Rare Tamil Literature &amp; Archives
        </p>
      </div>

      <div style="background-color: #ffffff; padding: 28px; border-radius: 8px; border: 1px solid #e7e5e4; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
        <p style="font-size: 15px; color: #1c1917; margin-top: 0;">
          வணக்கம் ${safeName},
        </p>
        <p style="font-size: 14px; color: #44403c; line-height: 1.6;">
          மேதகு களஞ்சியத்தில் வாசகர் கணக்கு தொடங்கியதற்கு நன்றி. உங்கள் மின்னஞ்சலை உறுதிசெய்த பிறகே கணக்கில் உள்நுழையவும் ஆர்டர் செய்யவும் முடியும்:
        </p>
        <p style="font-size: 13px; color: #57534e; line-height: 1.55;">
          Thank you for creating an account with Methagu Kalanjiyam. Please verify your email address before signing in:
        </p>

        <div style="text-align: center; margin: 28px 0;">
          <a href="${safeVerifyUrl}" style="background-color: #0A6847; color: #ffffff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 700; display: inline-block;">
            மின்னஞ்சலை உறுதிப்படுத்துக (Verify Email)
          </a>
        </div>

        <p style="font-size: 12px; color: #78716c; line-height: 1.5; margin-bottom: 0;">
          இந்த இணைப்பு 24 மணி நேரம் மட்டுமே செயல்பாட்டில் இருக்கும். பட்டன் வேலை செய்யவில்லை என்றால், கீழே உள்ள இணைப்பை உலாவியில் திறக்கவும்:<br/>
          <span style="color: #0A6847; word-break: break-all;">${safeVerifyUrl}</span>
        </p>
      </div>

      <div style="margin-top: 20px; font-size: 11px; color: #a8a29e; text-align: center;">
        <p style="margin: 0;">
          நீங்கள் இந்த கணக்கை உருவாக்கவில்லை என்றால், இந்த மின்னஞ்சலை புறக்கணிக்கலாம். If you did not create this account, please ignore this email.
        </p>
      </div>
    </div>
  `;

  const text = `
மேதகு களஞ்சியம் — வாசகர் கணக்கு உறுதிப்படுத்தல் (Email Verification)

வணக்கம் ${name || "வாசகரே"},

உங்கள் மின்னஞ்சலை உறுதிப்படுத்த பின்வரும் இணைப்பை திறக்கவும் (24 மணி நேரம் செல்லுபடியாகும்):
${verifyUrl}

Hello ${name || "Reader"},
Verify your Methagu Kalanjiyam account using the link above before signing in.
  `.trim();

  if (!transport) {
    return { success: true, simulated: true, id: `mock-verify-${Date.now()}` };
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
      console.error("Resend sendVerificationEmail error:", error.message);
      return { success: false, error: error.message };
    }

    return { success: true, id: data?.id };
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("Resend exception in sendVerificationEmail:", err?.message || "unknown error");
    return { success: false, error: err?.message || "Failed to dispatch email" };
  }
}

/**
 * Sends a notification if an account already exists for the attempted email address.
 * Prevents account enumeration while keeping the user informed.
 */
export async function sendAlreadyRegisteredEmail(params: {
  to: string;
  loginUrl: string;
}): Promise<EmailResult> {
  const { to, loginUrl } = params;
  const transport = getResendTransport();
  const safeEmail = escapeHtml(to);
  const safeLoginUrl = escapeHtml(loginUrl);

  const subject = "களஞ்சிய வாசகர் கணக்கு அறிவிப்பு — Account Notice";
  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #faf9f6; color: #1c1917; border-radius: 12px; border: 1px solid #e7e5e4;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="font-size: 20px; font-weight: 800; color: #0A6847; margin: 0;">
          மேதகு களஞ்சியம்
        </h1>
      </div>

      <div style="background-color: #ffffff; padding: 28px; border-radius: 8px; border: 1px solid #e7e5e4;">
        <p style="font-size: 14px; color: #44403c; line-height: 1.6; margin-top: 0;">
          இந்த மின்னஞ்சல் முகவரியில் (${safeEmail}) ஏற்கனவே ஒரு வாசகர் கணக்கு பதிவு செய்யப்பட்டுள்ளது.
        </p>
        <p style="font-size: 14px; color: #44403c; line-height: 1.6;">
          நீங்கள் உங்கள் கணக்கில் உள்நுழைய விரும்பினால், கீழே உள்ள இணைப்பைப் பயன்படுத்தவும்:
        </p>

        <div style="text-align: center; margin: 24px 0;">
          <a href="${safeLoginUrl}" style="background-color: #0A6847; color: #ffffff; padding: 10px 24px; border-radius: 8px; text-decoration: none; font-size: 13px; font-weight: 700; display: inline-block;">
            உள்நுழைய (Sign In)
          </a>
        </div>
      </div>
    </div>
  `;

  const text = `
மேதகு களஞ்சியம் — வாசகர் கணக்கு அறிவிப்பு

இந்த மின்னஞ்சல் முகவரியில் (${to}) ஏற்கனவே ஒரு வாசகர் கணக்கு உள்ளது.
உள்நுழைய: ${loginUrl}
  `.trim();

  if (!transport) {
    return { success: true, simulated: true, id: `mock-notice-${Date.now()}` };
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
      console.error("Resend sendAlreadyRegisteredEmail error:", error.message);
      return { success: false, error: error.message };
    }

    return { success: true, id: data?.id };
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("Resend exception in sendAlreadyRegisteredEmail:", err?.message || "unknown error");
    return { success: false, error: err?.message || "Failed to dispatch email" };
  }
}

export interface OrderConfirmationEmailItem {
  title: string;
  quantity: number;
  price: number;
  line_total?: number;
}

/**
 * Sends a bilingual Tamil + English order confirmation receipt & tracking link via Resend.
 */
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
  const transport = getResendTransport();
  const safeName = escapeHtml((customerName || "வாசகர் / Reader").trim());
  const safeOrderNumber = escapeHtml(orderNumber);
  const safeTrackingUrl = escapeHtml(trackingUrl);
  const totalFormatted = formatINR(totalAmount);

  const itemsHtml = items
    .map((item) => {
      const qty = Math.max(1, Number(item.quantity || 1));
      const lineTotal = Number(item.line_total ?? Number(item.price || 0) * qty);
      return `<li style="margin: 6px 0; color: #44403c; font-size: 13px;">
        <strong>${escapeHtml(item.title)}</strong> × ${qty} — ${escapeHtml(formatINR(lineTotal))}
      </li>`;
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

        <ul style="padding-left: 18px; margin: 16px 0;">
          ${itemsHtml}
        </ul>

        <div style="text-align: center; margin: 24px 0;">
          <a href="${safeTrackingUrl}" style="background-color: #0A6847; color: #ffffff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 700; display: inline-block;">
            ஆர்டர் ரசீது & அஞ்சல் கண்காணிப்பு / Track Order
          </a>
          ${
            invoiceUrl
              ? `<a href="${escapeHtml(invoiceUrl)}" style="background-color: #1c1917; color: #ffffff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-size: 13px; font-weight: 700; display: inline-block; margin-left: 8px;">
                  ரசீது PDF / Download Invoice
                </a>`
              : ""
          }
        </div>

        <p style="font-size: 12px; color: #78716c; line-height: 1.5; margin-bottom: 0;">
          தமிழ்நாடு & புதுச்சேரி: 2–4 வேலை நாட்களில் ST கூரியர் / விரைவு அஞ்சல் மூலம் அனுப்பப்படும்.
        </p>
      </div>
    </div>
  `;

  const text = `
மேதகு களஞ்சியம் — ஆர்டர் உறுதி (${orderNumber})

வணக்கம் ${customerName || "வாசகர்"},
உங்கள் ஆர்டர் ${orderNumber} வெற்றிகரமாக உறுதி செய்யப்பட்டது.
மொத்தத் தொகை / Total Paid: ${totalFormatted}

நூல்கள் / Items:
${itemsText}

ஆர்டர் ரசீது & கண்காணிப்பு இணைப்பு / Tracking Link:
${trackingUrl}
  `.trim();

  if (!transport) {
    return { success: true, simulated: true, id: `mock-order-email-${Date.now()}` };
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
      console.error("Resend sendOrderConfirmationEmail error:", error.message);
      return { success: false, error: error.message };
    }

    return { success: true, id: data?.id };
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("Resend exception in sendOrderConfirmationEmail:", err?.message || "unknown error");
    return { success: false, error: err?.message || "Failed to dispatch email" };
  }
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
  const transport = getResendTransport();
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

  if (!transport) {
    return { success: true, simulated: true, id: `mock-${event}-${Date.now()}` };
  }

  try {
    const { data, error } = await transport.send({
      from: DEFAULT_FROM,
      to,
      subject: labels.subject,
      html,
      text,
    });
    if (error) return { success: false, error: error.message };
    return { success: true, id: data?.id };
  } catch (err: unknown) {
    return { success: false, error: (err as { message?: string })?.message || "Email send error" };
  }
}
