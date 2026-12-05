import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth-service";
import { adminSettingsUpdateSchema } from "@/lib/validators/admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const adminSupabase = createAdminClient();
    const { data: settingsRows, error } = await adminSupabase.from("site_settings")
      .select("key, value, updated_at");

    if (error) {
      console.error("Failed to fetch settings:", error);
      return apiErrorResponse("/api/admin/settings", error, 500);
    }

    const settingsMap: Record<string, unknown> = {};
    (settingsRows || []).forEach((row: { key: string; value: unknown }) => {
      settingsMap[row.key] = row.value;
    });

    return NextResponse.json({
      settings: {
        general: settingsMap.general || {
          site_name: "மேதகு களஞ்சியம்",
          site_name_ta: "மேதகு களஞ்சியம்",
          site_name_en: "Methagu Kalanjiyam",
          site_tagline: "Rare Tamil Literature & National Archives",
          contact_phone: "+91 63846 54946",
          alt_phone: "+91 63846 54946",
          support_email: "contact@methagukalanjiyam.in",
          whatsapp_number: "916384654946",
          udyam_id: "UDYAM-TN-18-0101323",
          upi_id: "methagukalanjiyam@oksbi",
        },
        shipping: settingsMap.shipping || {
          default_courier: "st_courier",
          standard_shipping_fee: 60,
          other_india_shipping_fee: 100,
          free_shipping_threshold: 1000,
          deliverable_pincodes_mode: "all_india",
          deliverable_pincodes_note: "Speed Post delivers to all 19,100+ postal PIN codes in India. ST Courier covers Tamil Nadu, Puducherry and South India.",
          deliverable_pincodes_note_ta: "தமிழ்நாடு, புதுச்சேரி மற்றும் தென்னிந்தியாவிற்கு எஸ்டி கூரியர் மூலமும், இந்தியா முழுவதும் 19,100+ அஞ்சல் குறியீடுகளுக்கு விரைவு அஞ்சல் மூலமும் நூல்கள் அனுப்பப்படுகின்றன.",
        },
        payment: settingsMap.payment || {
          cod_enabled: false,
          razorpay_enabled: true,
        },
        terms: settingsMap.terms || {
          title_ta: "விதிமுறைகளும் நிபந்தனைகளும்",
          title_en: "Terms & Conditions",
          subtitle_ta: "மேதகு களஞ்சியம் புத்தக நிலையத்தின் சேவை விதிகள், அஞ்சல் கொள்கை மற்றும் நூல்கள் விநியோக விதிமுறைகள்.",
          subtitle_en: "Standard policies governing book acquisition, shipping timelines, packaging, and replacement guarantees.",
          content_ta: "",
          content_en: "",
        },
      },
    });
  } catch (err: unknown) {
    console.error("GET /api/admin/settings error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = adminSettingsUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { general, shipping, payment, terms } = parsed.data;
    const adminSupabase = createAdminClient();
    const nowIso = new Date().toISOString();

    if (general) {
      const { error } = await adminSupabase.from("site_settings").upsert({
        key: "general",
        value: general,
        updated_at: nowIso,
      });
      if (error) {
        return apiErrorResponse("/api/admin/settings", error, 500);
      }
    }

    if (shipping) {
      const { error } = await adminSupabase.from("site_settings").upsert({
        key: "shipping",
        value: shipping,
        updated_at: nowIso,
      });
      if (error) {
        return apiErrorResponse("/api/admin/settings", error, 500);
      }
    }

    if (payment) {
      const { error } = await adminSupabase.from("site_settings").upsert({
        key: "payment",
        value: payment,
        updated_at: nowIso,
      });
      if (error) {
        return apiErrorResponse("/api/admin/settings", error, 500);
      }
    }

    if (terms) {
      const { error } = await adminSupabase.from("site_settings").upsert({
        key: "terms",
        value: terms,
        updated_at: nowIso,
      });
      if (error) {
        return apiErrorResponse("/api/admin/settings", error, 500);
      }
      revalidatePath("/terms");
    }

    revalidateTag("settings");
    revalidatePath("/", "layout");
    revalidatePath("/cart");
    revalidatePath("/books");

    return NextResponse.json({ message: "Settings updated successfully in database" });
  } catch (err: unknown) {
    console.error("PATCH /api/admin/settings error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

