import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth-service";
import {
  adminSupporterCreateSchema,
  adminSupporterReorderSchema,
  adminSupporterUpdateSchema,
} from "@/lib/validators/admin";
import { deleteAdminAsset } from "@/lib/storage";
import type { AdminSupporter } from "@/types/admin";
import { resolveBilingualPair } from "@/lib/i18n";
import { getSupabaseStorageUrl } from "@/lib/book-images";

export const dynamic = "force-dynamic";

function isMissingSupporterColumnError(_error: unknown): boolean {
  const error = (_error ?? {}) as { code?: string; message?: string };
  const msg = String(error?.message || "");
  return (
    error?.code === "PGRST204" ||
    error?.code === "42703" ||
    msg.includes("name_") ||
    msg.includes("tagline_") ||
    msg.includes("description_") ||
    msg.includes("photo_alt_")
  );
}

function mapSupabaseSupporterRow(row: { id: string; name?: string; name_ta?: string; name_en?: string; role_title?: string; role_ta?: string; role_en?: string; location?: string; bio?: string; bio_ta?: string; bio_en?: string; photo_url?: string; image_url?: string; website_url?: string; facebook_url?: string; sort_order?: number; is_active?: boolean; status?: string; tagline_en?: string; tagline_ta?: string; tagline?: string; description_en?: string; description_ta?: string; description?: string; photo_alt_en?: string; photo_alt_ta?: string; logo_or_photo_url?: string; avatar_url?: string; logo_or_photo_path?: string; created_at?: string }): AdminSupporter {
  const namePair = resolveBilingualPair({
    en: row.name_en,
    ta: row.name_ta,
    legacy: row.name,
  });
  const taglinePair = resolveBilingualPair({
    en: row.tagline_en,
    ta: row.tagline_ta,
    legacy: row.tagline,
  });
  const descPair = resolveBilingualPair({
    en: row.description_en,
    ta: row.description_ta,
    legacy: row.description,
  });

  return {
    id: row.id,
    nameEn: namePair.en || row.name || "",
    nameTa: namePair.ta || "",
    roleEn: row.role_en || descPair.en || "Archival Contributor",
    roleTa: row.role_ta || "",
    taglineEn: taglinePair.en || undefined,
    taglineTa: taglinePair.ta || undefined,
    descriptionEn: descPair.en || undefined,
    descriptionTa: descPair.ta || undefined,
    photoAltEn: row.photo_alt_en || undefined,
    photoAltTa: row.photo_alt_ta || undefined,
    image:
      row.logo_or_photo_url ||
      row.avatar_url ||
      getSupabaseStorageUrl("supporters", "harvin.webp"),
    logo_or_photo_path: row.logo_or_photo_path || undefined,
    logo_or_photo_url: row.logo_or_photo_url || undefined,
    website_url: row.website_url || undefined,
    tagline: row.tagline || undefined,
    description: row.description || undefined,
    sort_order: row.sort_order ?? 0,
    status: (row.status === "draft" ? "draft" : row.status === "published" ? "published" : row.is_active ? "published" : "draft") as "draft" | "published",
    instagramUrl: row.website_url || undefined,
    facebookUrl: row.facebook_url || undefined,
    whatsappUrl: undefined,
    isActive: Boolean(row.is_active ?? true),
    joinedAt: (row.created_at ? row.created_at.split("T")[0] : "") || "2024-01-01",
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const adminSupabase = createAdminClient();
    const { data, error } = await adminSupabase.from("supporters")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (error) {
      return apiErrorResponse("/api/admin/supporters", error, 500);
    }

    return NextResponse.json({ supporters: (data || []).map(mapSupabaseSupporterRow) });
  } catch (err: unknown) {
    console.error("GET /api/admin/supporters error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const parseResult = adminSupporterCreateSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid supporter data", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const val = parseResult.data;
    const namePair = resolveBilingualPair({
      en: val.name_en || val.nameEn,
      ta: val.name_ta || val.nameTa,
      legacy: val.name,
    });
    const descPair = resolveBilingualPair({
      en: val.description_en,
      ta: val.description_ta,
      legacy: val.description,
    });
    const taglinePair = resolveBilingualPair({
      en: val.tagline_en,
      ta: val.tagline_ta,
      legacy: val.tagline,
    });

    const name = namePair.en || namePair.ta || val.name || "Archive Supporter";
    const roleEn = val.role_en || val.roleEn || descPair.en || "Archival Contributor";
    const roleTa = val.role_ta || val.roleTa || "";
    const photoUrl = val.logo_or_photo_url || val.image || getSupabaseStorageUrl("supporters", "harvin.webp");
    const photoPath = val.logo_or_photo_path || null;
    const isActive = val.isActive ?? val.is_active ?? true;
    const status = val.status || (isActive ? "published" : "draft");
    const sortOrder = val.sort_order ?? 0;
    const websiteUrl = val.website_url || val.instagramUrl || null;

    const adminSupabase = createAdminClient();
    const baseInsert = {
      name,
      role_en: roleEn,
      role_ta: roleTa || null,
      tagline: taglinePair.ta || taglinePair.en || null,
      description: descPair.en || descPair.ta || roleEn,
      logo_or_photo_path: photoPath,
      logo_or_photo_url: photoUrl,
      avatar_url: photoUrl,
      website_url: websiteUrl,
      sort_order: sortOrder,
      status,
      is_active: isActive,
    };
    const fullInsert = {
      ...baseInsert,
      name_en: namePair.en || null,
      name_ta: namePair.ta || null,
      tagline_en: taglinePair.en || null,
      tagline_ta: taglinePair.ta || null,
      description_en: descPair.en || null,
      description_ta: descPair.ta || null,
      photo_alt_en: val.photo_alt_en || null,
      photo_alt_ta: val.photo_alt_ta || null,
    };

    let { data: createdRow, error: insertErr } = await adminSupabase.from("supporters")
      .insert(fullInsert)
      .select()
      .single();

    if (insertErr && isMissingSupporterColumnError(insertErr)) {
      const retry = await adminSupabase.from("supporters")
        .insert(baseInsert)
        .select()
        .single();
      createdRow = retry.data;
      insertErr = retry.error;
    }

    if (insertErr || !createdRow) {
      return NextResponse.json(
        { error: "Failed to create supporter." },
        { status: 500 }
      );
    }

    const newSupporter: AdminSupporter = mapSupabaseSupporterRow(createdRow);

    try {
      revalidateTag("supporters");
      revalidatePath("/supporters");
      revalidatePath("/");
    } catch {
      // Ignore cache revalidation errors
    }

    return NextResponse.json(
      { supporter: newSupporter, message: "Member created successfully" },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error("POST /api/admin/supporters error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const parseResult = adminSupporterUpdateSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid supporter update data", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }
    const { id, ...updates } = parseResult.data;

    // Try Supabase update
    try {
      const adminSupabase = createAdminClient();

      // Check if image is being replaced and clean up orphan file
      if (updates.logo_or_photo_path !== undefined) {
        const { data: existing } = await adminSupabase.from("supporters")
          .select("logo_or_photo_path")
          .eq("id", id)
          .single();

        if (
          existing?.logo_or_photo_path &&
          existing.logo_or_photo_path !== updates.logo_or_photo_path &&
          existing.logo_or_photo_path.startsWith("supporters/")
        ) {
          await deleteAdminAsset("supporters", existing.logo_or_photo_path);
        }
      }

      const baseUpdates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };
      const nameEnVal = updates.name_en ?? updates.nameEn;
      const nameTaVal = updates.name_ta ?? updates.nameTa;
      if (nameEnVal || nameTaVal || updates.name) {
        baseUpdates.name = nameEnVal || nameTaVal || updates.name;
      }
      if (updates.role_en !== undefined || updates.roleEn !== undefined) {
        baseUpdates.role_en = updates.role_en ?? updates.roleEn;
      }
      if (updates.role_ta !== undefined || updates.roleTa !== undefined) {
        baseUpdates.role_ta = updates.role_ta ?? updates.roleTa;
      }
      if (updates.tagline !== undefined || updates.tagline_en !== undefined || updates.tagline_ta !== undefined) {
        baseUpdates.tagline = updates.tagline_en ?? updates.tagline_ta ?? updates.tagline;
      }
      if (updates.description !== undefined || updates.description_en !== undefined || updates.description_ta !== undefined) {
        baseUpdates.description = updates.description_en ?? updates.description_ta ?? updates.description;
      }
      if (updates.logo_or_photo_path !== undefined) {
        baseUpdates.logo_or_photo_path = updates.logo_or_photo_path;
      }
      if (updates.logo_or_photo_url !== undefined || updates.image !== undefined) {
        const url = updates.logo_or_photo_url || updates.image;
        baseUpdates.logo_or_photo_url = url;
        baseUpdates.avatar_url = url;
      }
      if (updates.website_url !== undefined || updates.instagramUrl !== undefined) {
        baseUpdates.website_url = updates.website_url || updates.instagramUrl;
      }
      if (updates.sort_order !== undefined) baseUpdates.sort_order = updates.sort_order;
      if (updates.status !== undefined) baseUpdates.status = updates.status;
      if (updates.isActive !== undefined || updates.is_active !== undefined) {
        baseUpdates.is_active = updates.isActive ?? updates.is_active;
        if (updates.status === undefined) {
          baseUpdates.status = baseUpdates.is_active ? "published" : "draft";
        }
      } else if (updates.status !== undefined) {
        baseUpdates.is_active = updates.status === "published";
      }

      const fullUpdates: Record<string, unknown> = { ...baseUpdates };
      if (nameEnVal !== undefined) fullUpdates.name_en = nameEnVal;
      if (nameTaVal !== undefined) fullUpdates.name_ta = nameTaVal;
      if (updates.tagline_en !== undefined) fullUpdates.tagline_en = updates.tagline_en;
      if (updates.tagline_ta !== undefined) fullUpdates.tagline_ta = updates.tagline_ta;
      if (updates.description_en !== undefined) fullUpdates.description_en = updates.description_en;
      if (updates.description_ta !== undefined) fullUpdates.description_ta = updates.description_ta;
      if (updates.photo_alt_en !== undefined) fullUpdates.photo_alt_en = updates.photo_alt_en;
      if (updates.photo_alt_ta !== undefined) fullUpdates.photo_alt_ta = updates.photo_alt_ta;

      let { data: updatedRow, error: updError } = await adminSupabase.from("supporters")
        .update(fullUpdates)
        .eq("id", id)
        .select()
        .maybeSingle();

      if (updError && isMissingSupporterColumnError(updError)) {
        const retry = await adminSupabase.from("supporters")
          .update(baseUpdates)
          .eq("id", id)
          .select()
          .maybeSingle();
        updatedRow = retry.data;
        updError = retry.error;
      }

      if (updError) {
        return apiErrorResponse("/api/admin/supporters", updError, 500);
      }
      if (!updatedRow) {
        return NextResponse.json({ error: "Supporter not found in database." }, { status: 404 });
      }

      try {
        revalidateTag("supporters");
      revalidatePath("/supporters");
        revalidatePath("/");
      } catch { }
      return NextResponse.json({
        supporter: mapSupabaseSupporterRow(updatedRow),
        message: "Member updated successfully",
      });
    } catch (_dbErrRaw: unknown) {
    const dbErr = (_dbErrRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
      return NextResponse.json(
        { error: "Database error updating supporter." },
        { status: 500 }
      );
    }
  } catch (err: unknown) {
    console.error("PATCH /api/admin/supporters error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Member ID is required" }, { status: 400 });
    }

    // Try Supabase delete with image cleanup
    try {
      const adminSupabase = createAdminClient();
      const { data: existing } = await adminSupabase.from("supporters")
        .select("logo_or_photo_path")
        .eq("id", id)
        .single();

      if (existing?.logo_or_photo_path && existing.logo_or_photo_path.startsWith("supporters/")) {
        await deleteAdminAsset("supporters", existing.logo_or_photo_path);
      }

      const { error: delErr } = await adminSupabase.from("supporters").delete().eq("id", id);
      if (delErr) {
        return apiErrorResponse("/api/admin/supporters", delErr, 500);
      }
    } catch (_dbErrRaw: unknown) {
    const dbErr = (_dbErrRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
      return apiErrorResponse("/api/admin/supporters", dbErr, 500);
    }

    try {
      revalidateTag("supporters");
      revalidatePath("/supporters");
      revalidatePath("/");
    } catch {
      // Ignore cache revalidation errors
    }

    return NextResponse.json({ success: true, message: "Member deleted successfully" });
  } catch (err: unknown) {
    console.error("DELETE /api/admin/supporters error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const parseResult = adminSupporterReorderSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid member order payload", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const adminSupabase = createAdminClient();
    const { data: existingRows, error: fetchErr } = await adminSupabase.from("supporters")
      .select("id")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (fetchErr) {
      return apiErrorResponse("/api/admin/supporters", fetchErr, 500);
    }

    const existingIds: string[] = (existingRows || []).map((r: { id: string }) => String(r.id));
    const existingSet = new Set(existingIds);
    const seen = new Set<string>();
    const finalOrder: string[] = [];

    for (const id of parseResult.data.orderedIds) {
      if (existingSet.has(id) && !seen.has(id)) {
        seen.add(id);
        finalOrder.push(id);
      }
    }
    for (const id of existingIds) {
      if (!seen.has(id)) {
        seen.add(id);
        finalOrder.push(id);
      }
    }

    const nowIso = new Date().toISOString();
    const updateResults = await Promise.all(
      finalOrder.map((id, idx) =>
        adminSupabase.from("supporters")
          .update({ sort_order: idx, updated_at: nowIso })
          .eq("id", id)
      )
    );

    const failedUpdate = updateResults.find((r) => r?.error);
    if (failedUpdate?.error) {
      return apiErrorResponse("/api/admin/supporters", failedUpdate.error, 500);
    }

    const { data: refreshedRows, error: refreshErr } = await adminSupabase.from("supporters")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (refreshErr) {
      return apiErrorResponse("/api/admin/supporters", refreshErr, 500);
    }

    try {
      revalidateTag("supporters");
      revalidatePath("/supporters");
      revalidatePath("/");
    } catch {
      // Ignore cache revalidation errors
    }

    return NextResponse.json({
      supporters: (refreshedRows || []).map(mapSupabaseSupporterRow),
      message: "Member roster order updated successfully",
    });
  } catch (err: unknown) {
    console.error("PUT /api/admin/supporters error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
