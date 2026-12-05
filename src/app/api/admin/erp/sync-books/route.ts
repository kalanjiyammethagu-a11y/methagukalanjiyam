import { apiErrorResponse } from "@/lib/api-error";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-service";
import { getERPClient } from "@/lib/erp/erp-client";
import { logERPAudit } from "@/lib/erp/sync-queue";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const client = getERPClient();
    const health = await client.checkHealth();

    if (!health.isReachable) {
      await logERPAudit({
        action: "sync_item",
        status: "offline_queued",
        message: `Catalog sync deferred: ${health.tunnelMessage || "ERP offline"}`,
      });

      return NextResponse.json({
        success: false,
        isTunnelOffline: health.isTunnelOffline,
        error: health.tunnelMessage || "ERP server is not reachable right now.",
        totalBooks: 0,
        syncedCount: 0,
      });
    }

    const adminSupabase = createAdminClient();
    const { data, error: booksErr } = await adminSupabase.from("books").select(
      "id, title, title_en, price, description, description_en, cover_image_url, cover_front"
    );

    if (booksErr) {
      return apiErrorResponse("/api/admin/erp/sync-books", booksErr, 500);
    }

    const booksToSync: Array<{
      id: string;
      title: string;
      price: number;
      description?: string;
      image?: string;
    }> = (data || []).map((b: { id: string; title?: string | null; title_en?: string | null; price?: number | null; description?: string | null; description_en?: string | null; cover_image_url?: string | null; cover_front?: string | null }) => ({
      id: b.id,
      title: b.title_en || b.title || "",
      price: Number(b.price || 0),
      description: b.description_en || b.description || undefined,
      image: b.cover_image_url || b.cover_front || undefined,
    }));

    let syncedCount = 0;
    const errors: string[] = [];

    for (const book of booksToSync) {
      try {
        await client.syncItem({
          item_code: `BK-${book.id.toUpperCase()}`,
          item_name: book.title,
          item_group: client.getConfig().defaultItemGroup,
          stock_uom: "Nos",
          is_stock_item: 1,
          standard_rate: book.price,
          description: book.description,
          image: book.image,
        });
        syncedCount++;
      } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
        errors.push(`${book.title}: ${err.message}`);
      }
    }

    await logERPAudit({
      action: "sync_item",
      status: syncedCount > 0 || booksToSync.length === 0 ? "success" : "failed",
      message: `Synced ${syncedCount}/${booksToSync.length} books into ERP Item master.`,
      details: { syncedCount, total: booksToSync.length, errors },
    });

    return NextResponse.json({
      success: true,
      totalBooks: booksToSync.length,
      syncedCount,
      errors: errors.slice(0, 5),
    });
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("POST /api/admin/erp/sync-books error:", err);
    return apiErrorResponse("/api/admin/erp/sync-books", err, 500);
  }
}
