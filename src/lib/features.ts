import {
  DEFAULT_SHIPPING_CONFIG,
  type StoreShippingConfig,
} from "@/lib/shipping-rules";
import { DISPLAY_PHONE, WHATSAPP_NUMBER } from "@/lib/whatsapp";

/**
 * Centralized feature toggles & tunable storefront/admin constants.
 * Any quick-win capability can be switched off via a single boolean here.
 */
export const FEATURE_FLAGS = {
  searchNoResultsFallback: true,
  urlSyncedBookFilters: true,
  productLowStockUrgency: true,
  productPincodeDeliveryEstimate: true,
  productWhatsappShareAndAsk: true,
  productTrustStrip: true,
  recentlyViewedStrip: true,
  cartSaveForLaterAndClear: true,
  accountOrderReorder: true,
  unguessableOrderTrackingLink: true,
  orderConfirmationEmail: true,
  printableInvoiceAndSlip: true,
  adminDashboardTodayStrip: true,
  adminOrdersBulkAndCsv: true,
  adminBooksInlineEditAndHistory: true,
  adminBooksDuplicate: true,
} as const;

export type FeatureFlagKey = keyof typeof FEATURE_FLAGS;

export const STORE_TUNABLES = {
  lowStockThreshold: 5,
  recentlyViewedMax: 6,
  popularFallbackCount: 4,
  defaultFreeShippingThreshold: DEFAULT_SHIPPING_CONFIG.free_shipping_threshold,
  shopNameTa: "மேதகு களஞ்சியம்",
  shopNameEn: "Methagu Kalanjiyam",
  shopSubtitleTa: "அரிய தமிழ் ஆவணக் காப்பகம்",
  shopSubtitleEn: "Rare Tamil Literature & National Archives",
  shopLocationTa: "தமிழ்நாடு, இந்தியா",
  shopLocationEn: "Tamil Nadu, India",
  supportPhone: DISPLAY_PHONE,
  supportWhatsapp: WHATSAPP_NUMBER,
  supportEmail: "contact@methagukalanjiyam.in",
  udyamId: "UDYAM-TN-18-0101323",
} as const;

export const TRUST_STRIP_ITEMS = [
  {
    id: "payment",
    titleTa: "100% பாதுகாப்பான கட்டணம்",
    titleEn: "100% Secure Payment",
    descTa: "UPI / GPay / Card (Razorpay)",
    descEn: "UPI / GPay / Cards via Razorpay",
  },
  {
    id: "dispatch",
    titleTa: "2-4 நாட்களில் விரைவு அஞ்சல்",
    titleEn: "Fast 2-4 Day Dispatch",
    descTa: "ST கூரியர் & India Speed Post",
    descEn: "ST Courier & India Speed Post",
  },
  {
    id: "replacement",
    titleTa: "சேதமடைந்தால் மாற்று நூல்",
    titleEn: "Damage Replacement",
    descTa: "பார்சல் சேதமடைந்தால் இலவச மாற்று",
    descEn: "Free replacement for transit damage",
  },
] as const;

export interface PincodeDeliveryEstimate {
  valid: boolean;
  pincode: string;
  zone: "tamil-nadu" | "south-india" | "rest-of-india";
  shippingRegion: "tamil-nadu" | "other-india";
  fee: number;
  freeThreshold: number;
  etaTa: string;
  etaEn: string;
  carrierTa: string;
  carrierEn: string;
  zoneLabelTa: string;
  zoneLabelEn: string;
}

const INDIAN_PINCODE_REGEX = /^[1-9][0-9]{5}$/;

export function isValidIndianPincode(rawPincode: string): boolean {
  const digits = String(rawPincode || "").replace(/\D/g, "");
  return INDIAN_PINCODE_REGEX.test(digits);
}

/**
 * Estimates shipping cost and delivery ETA from a 6-digit Indian postal PIN code
 * using a deterministic static postal-zone lookup (no external API calls).
 */
export function estimateDeliveryByPincode(
  rawPincode: string,
  shippingConfig: Pick<
    StoreShippingConfig,
    "standard_shipping_fee" | "other_india_shipping_fee" | "free_shipping_threshold"
  > = DEFAULT_SHIPPING_CONFIG
): PincodeDeliveryEstimate | null {
  const digits = String(rawPincode || "").replace(/\D/g, "");
  if (!INDIAN_PINCODE_REGEX.test(digits)) {
    return null;
  }

  const prefix2 = Number(digits.slice(0, 2));
  const prefix3 = Number(digits.slice(0, 3));
  const freeThreshold = Number(
    shippingConfig.free_shipping_threshold ?? STORE_TUNABLES.defaultFreeShippingThreshold
  );
  const tnFee = Number(shippingConfig.standard_shipping_fee ?? DEFAULT_SHIPPING_CONFIG.standard_shipping_fee);
  const otherFee = Number(shippingConfig.other_india_shipping_fee ?? DEFAULT_SHIPPING_CONFIG.other_india_shipping_fee);

  // Tamil Nadu (600-643) & Puducherry (605, 607, 609, 611)
  if ((prefix3 >= 600 && prefix3 <= 643) || digits.startsWith("605")) {
    return {
      valid: true,
      pincode: digits,
      zone: "tamil-nadu",
      shippingRegion: "tamil-nadu",
      fee: tnFee,
      freeThreshold,
      etaTa: "2–4 வேலை நாட்களில் கிடைக்கும்",
      etaEn: "Est. delivery in 2–4 working days",
      carrierTa: "ST கூரியர் / India Speed Post",
      carrierEn: "ST Courier / India Speed Post",
      zoneLabelTa: "தமிழ்நாடு & புதுச்சேரி",
      zoneLabelEn: "Tamil Nadu & Puducherry",
    };
  }

  // Neighbouring South India (Kerala 67-69, AP/TS 50-53, Karnataka 56-59)
  if ((prefix2 >= 67 && prefix2 <= 69) || (prefix2 >= 50 && prefix2 <= 53) || (prefix2 >= 56 && prefix2 <= 59)) {
    return {
      valid: true,
      pincode: digits,
      zone: "south-india",
      shippingRegion: "other-india",
      fee: otherFee,
      freeThreshold,
      etaTa: "3–5 வேலை நாட்களில் கிடைக்கும்",
      etaEn: "Est. delivery in 3–5 working days",
      carrierTa: "India Speed Post / ST கூரியர்",
      carrierEn: "India Speed Post / ST Courier",
      zoneLabelTa: "தென்னிந்தியா",
      zoneLabelEn: "South India",
    };
  }

  return {
    valid: true,
    pincode: digits,
    zone: "rest-of-india",
    shippingRegion: "other-india",
    fee: otherFee,
    freeThreshold,
    etaTa: "4–7 வேலை நாட்களில் கிடைக்கும்",
    etaEn: "Est. delivery in 4–7 working days",
    carrierTa: "India Speed Post (19,100+ PIN)",
    carrierEn: "India Speed Post (All India)",
    zoneLabelTa: "இந்தியா முழுவதும்",
    zoneLabelEn: "Rest of India",
  };
}

/**
 * Normalizes an Indian mobile number to clean 10 digits or +91 display form.
 */
export function normalizeIndianPhoneDigits(rawPhone: string): string {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidIndianPhone(rawPhone: string): boolean {
  const normalized = normalizeIndianPhoneDigits(rawPhone);
  return /^[6-9][0-9]{9}$/.test(normalized);
}

/**
 * Escapes CSV cell values cleanly and neutralizes spreadsheet formula injection
 * (`=`, `+`, `-`, `@`, `\t`, `\r`) before quoting.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
