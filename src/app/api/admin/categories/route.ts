import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/auth-service";
import { adminCategorySchema, adminCategoryUpdateSchema } from "@/lib/validators/admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const adminSupabase = createAdminClient();
    const { data: categories, error } = await adminSupabase.from("categories")
      .select("*, books(count)")
      .order("sort_order", { ascending: true });

    if (error) {
      console.error("Failed to fetch admin categories:", error);
      return apiErrorResponse("/api/admin/categories", error, 500);
    }

    const formatted = (categories || []).map((cat: { id: string; slug: string; name_ta: string; name_en: string; description_ta?: string; description_en?: string; sort_order?: number; is_active?: boolean; book_count?: number; books?: Array<{ count?: number }> }) => ({
      ...cat,
      book_count: cat.books?.[0]?.count ?? cat.book_count ?? 0,
    }));
    return NextResponse.json({ categories: formatted });
  } catch (err: unknown) {
    console.error("GET /api/admin/categories error:", err);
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
    const parseResult = adminCategorySchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid category data", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }
    const { name_ta, name_en, description_en, description_ta, slug, sort_order, is_active } = parseResult.data;

    const generatedSlug =
      slug ||
      name_en
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)+/g, "") ||
      `cat-${Date.now()}`;

    const adminSupabase = createAdminClient();
    const { data: newCat, error } = await adminSupabase.from("categories")
      .insert({
        name_ta,
        name_en,
        description_en: description_en || null,
        description_ta: description_ta || null,
        slug: generatedSlug,
        sort_order: sort_order !== undefined ? Number(sort_order) : 99,
        is_active: is_active !== undefined ? Boolean(is_active) : true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: `A category with slug "${generatedSlug}" already exists.` },
          { status: 409 }
        );
      }
      console.error("Failed to insert category:", error);
      return apiErrorResponse("/api/admin/categories", error, 500);
    }

    revalidateTag("categories");
    revalidatePath("/");
    revalidatePath("/books");
    revalidatePath("/admin/books");

    return NextResponse.json({ category: { ...newCat, book_count: 0 }, message: "Category created successfully" }, { status: 201 });
  } catch (err: unknown) {
    console.error("POST /api/admin/categories error:", err);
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
    const { id, ...updates } = body;

    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Category ID is required" }, { status: 400 });
    }

    const parseResult = adminCategoryUpdateSchema.safeParse(updates);
    if (!parseResult.success) {
      return NextResponse.json(
        { error: "Invalid category update data", details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const payload: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (updates.name_ta !== undefined) payload.name_ta = updates.name_ta;
    if (updates.name_en !== undefined) payload.name_en = updates.name_en;
    if (updates.description_en !== undefined) payload.description_en = updates.description_en;
    if (updates.description_ta !== undefined) payload.description_ta = updates.description_ta;
    if (updates.slug !== undefined) payload.slug = updates.slug;
    if (updates.sort_order !== undefined) payload.sort_order = Number(updates.sort_order);
    if (updates.is_active !== undefined) payload.is_active = Boolean(updates.is_active);

    const adminSupabase = createAdminClient();
    const { data: updatedCat, error } = await adminSupabase.from("categories")
      .update(payload)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { error: `A category with slug "${updates.slug}" already exists.` },
          { status: 409 }
        );
      }
      console.error("Failed to update category:", error);
      return apiErrorResponse("/api/admin/categories", error, 500);
    }

    revalidateTag("categories");
    revalidatePath("/");
    revalidatePath("/books");
    revalidatePath("/admin/books");

    return NextResponse.json({ category: updatedCat, message: "Category updated successfully" });
  } catch (err: unknown) {
    console.error("PATCH /api/admin/categories error:", err);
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
    const permanent = searchParams.get("permanent") === "true";

    if (!id) {
      return NextResponse.json({ error: "Category ID is required" }, { status: 400 });
    }

    const adminSupabase = createAdminClient();

    if (!permanent) {
      // Soft-delete: mark inactive so existing foreign keys are never broken
      const { data, error } = await adminSupabase.from("categories")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select()
        .single();

      if (error) {
        return apiErrorResponse("/api/admin/categories", error, 500);
      }

      revalidateTag("categories");
    revalidatePath("/");
      revalidatePath("/books");
      revalidatePath("/admin/books");

      return NextResponse.json({ message: "Category deactivated successfully", category: data });
    }

    // Hard delete: check if books reference this category first
    const { count, error: countError } = await adminSupabase.from("books")
      .select("id", { count: "exact", head: true })
      .eq("category_id", id);

    if (countError) {
      return apiErrorResponse("/api/admin/categories", countError, 500);
    }

    if (count && count > 0) {
      return NextResponse.json(
        { error: `Cannot permanently delete: ${count} book(s) belong to this category. Deactivate it instead.` },
        { status: 409 }
      );
    }

    const { error: delError } = await adminSupabase.from("categories")
      .delete()
      .eq("id", id);

    if (delError) {
      return apiErrorResponse("/api/admin/categories", delError, 500);
    }

    revalidateTag("categories");
    revalidatePath("/");
    revalidatePath("/books");
    revalidatePath("/admin/books");

    return NextResponse.json({ message: "Category permanently deleted" });
  } catch (err: unknown) {
    console.error("DELETE /api/admin/categories error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
