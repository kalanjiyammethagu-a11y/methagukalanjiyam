import { z } from "zod";

/**
 * Validates critical environment variables at startup.
 * Throws a formatted error if required variables are missing or malformed.
 */
const envSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url("Invalid Supabase URL"),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(10, "Supabase anon key is required"),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(10, "Supabase service role key is required").optional(),
  
  NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  RAZORPAY_AUTO_CAPTURE: z.enum(["true", "false"]).default("true"),

  SELLER_LEGAL_NAME: z.string().default("Methagu Kalanjiyam (Deepak Haarvin S)"),
  SELLER_GSTIN: z.string().optional(),
  SELLER_PAN: z.string().optional(),
  SELLER_UDYAM_NUMBER: z.string().default("UDYAM-TN-18-0101323"),
  SELLER_STATE: z.string().default("Tamil Nadu"),
  SELLER_ADDRESS: z
    .string()
    .default("211/1, South Street, Kanarpatti, Manur, Tirunelveli, Tamil Nadu - 627201"),
  INVOICE_PREFIX: z.string().default("MK"),
  INVOICE_TAX_MODE: z.enum(["bill_of_supply", "tax_invoice"]).default("bill_of_supply"),

  ERP_URL: z.string().url("Invalid ERP URL").optional(),
  ERP_API_KEY: z.string().optional(),
  ERP_API_SECRET: z.string().optional(),
  ERP_ENABLED: z.string().optional(),
  ERP_AUTO_SYNC_ORDERS: z.string().optional(),
  ERP_COMPANY: z.string().optional(),
  ERP_DEFAULT_ITEM_GROUP: z.string().optional(),
  ERP_SYNC_TOKEN: z.string().optional(),

  AUTH_SECRET: z.string().min(16, "AUTH_SECRET must be at least 16 characters").optional(),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().optional(),

  NEXT_PUBLIC_SITE_URL: z.string().url("Invalid site URL").default("https://methagukalanjiyam.in"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof envSchema>;

let validatedEnv: Env | null = null;

export function getValidatedEnv(): Env {
  if (validatedEnv) {
    return validatedEnv;
  }

  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const errorMessages = Object.entries(result.error.flatten().fieldErrors)
      .map(([key, errors]) => `  - ${key}: ${errors?.join(", ")}`)
      .join("\n");

    if (process.env.NODE_ENV === "production") {
      throw new Error(
        `[FATAL] Missing or invalid production environment variables:\n${errorMessages}`
      );
    } else {
      console.warn(
        `⚠️ [Config Warning] Environment variables configuration issues:\n${errorMessages}`
      );
    }
  }

  if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_CHECKOUT !== "true") {
    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    if (!keyId || !process.env.RAZORPAY_KEY_SECRET || !process.env.RAZORPAY_WEBHOOK_SECRET) {
      throw new Error(
        "[FATAL] Production Razorpay keys (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET) must be configured."
      );
    }
  }

  validatedEnv = (result.success ? result.data : process.env) as Env;
  return validatedEnv;
}

/**
 * Enforces that a required server secret is defined and not a default placeholder.
 * Throws a fatal error if missing or placeholder.
 */
export function requireServerEnv(key: string): string {
  const value = process.env[key];
  if (!value || value.trim() === "" || value.includes("placeholder")) {
    throw new Error(
      `[FATAL] Required server secret "${key}" is missing or unconfigured.`
    );
  }
  return value.trim();
}

