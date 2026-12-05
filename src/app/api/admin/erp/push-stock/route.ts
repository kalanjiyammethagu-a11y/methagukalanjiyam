import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-service";
import { getERPClient } from "@/lib/erp/erp-client";
import { logERPAudit } from "@/lib/erp/sync-queue";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ERPPushStockItem } from "@/types/erp";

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
        message: `Stock push to ERP deferred: ${health.tunnelMessage || "ERP offline"}`,
      });

      return NextResponse.json({
        success: false,
        isTunnelOffline: health.isTunnelOffline,
        error: health.tunnelMessage || "ERP server is not reachable right now.",
        totalBooks: 0,
        pushedCount: 0,
        items: [],
      });
    }

    const adminSupabase = createAdminClient();
    const { data: books, error: booksErr } = await adminSupabase.from("books").select(
      "id, slug, title, title_en, price, stock, description, description_en, cover_image_url, cover_front"
    );

    if (booksErr) {
      return NextResponse.json({ error: booksErr.message }, { status: 500 });
    }

    const allBooksList: Array<{ id: string; title?: string; title_en?: string; stock?: number; price?: number; description_en?: string; description?: string; cover_image_url?: string; cover_front?: string }> = Array.isArray(books) ? books : [];
    const warehouse = await client.resolveWarehouse();
    const itemGroup = client.getConfig().defaultItemGroup;

    // Ensure every book exists in ERP Item master before pushing stock reconciliation
    let existingCodes = new Set<string>();
    try {
      const erpItems = await client.fetchItems(500);
      for (const item of erpItems) {
        const code = (item.item_code || "").trim().toUpperCase();
        if (code) existingCodes.add(code);
      }
    } catch {
      existingCodes = new Set<string>();
    }

    const pushItems: Array<{ item_code: string; qty: number; valuation_rate: number }> = [];
    const results: ERPPushStockItem[] = [];
    const itemErrors: string[] = [];

    for (const book of allBooksList) {
      const itemCode = `BK-${String(book.id).toUpperCase()}`;
      const title = String(book.title_en || book.title || itemCode);
      const stockQty = Math.max(0, Math.floor(Number(book.stock ?? 0)));
      const rate = Math.max(0, Number(book.price ?? 0));

      if (!existingCodes.has(itemCode)) {
        try {
          await client.syncItem({
            item_code: itemCode,
            item_name: title,
            item_group: itemGroup,
            stock_uom: "Nos",
            is_stock_item: 1,
            standard_rate: rate,
            description: book.description_en || book.description || title,
            image: book.cover_image_url || book.cover_front,
          });
          existingCodes.add(itemCode);
        } catch (_itemErrRaw: unknown) {
    const itemErr = (_itemErrRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
          itemErrors.push(`${title}: ${itemErr.message}`);
          results.push({
            bookId: book.id,
            title,
            itemCode,
            stock: stockQty,
            pushed: false,
            error: itemErr.message,
          });
          continue;
        }
      }

      pushItems.push({
        item_code: itemCode,
        qty: stockQty,
        valuation_rate: rate,
      });
      results.push({
        bookId: book.id,
        title,
        itemCode,
        stock: stockQty,
        pushed: true,
      });
    }

    if (pushItems.length === 0) {
      return NextResponse.json({
        success: false,
        error: itemErrors[0] || "No eligible books available to push to ERP.",
        totalBooks: allBooksList.length,
        pushedCount: 0,
        warehouse,
        items: results,
      });
    }

    const { method, document } = await client.pushStockReconciliation({
      warehouse,
      items: pushItems,
      remarks: `Website Catalog Stock Push (${pushItems.length} books) -> ${warehouse}`,
    });

    const documentName = document?.name || null;

    await logERPAudit({
      action: "sync_item",
      status: "success",
      message: `Pushed ${pushItems.length}/${allBooksList.length} books' stock to ERP (${warehouse}) via ${method}${documentName ? ` [${documentName}]` : ""}.`,
      details: {
        warehouse,
        method,
        documentName,
        totalBooks: allBooksList.length,
        pushedCount: pushItems.length,
        itemErrors: itemErrors.slice(0, 5),
      },
    });

    return NextResponse.json({
      success: true,
      totalBooks: allBooksList.length,
      pushedCount: pushItems.length,
      warehouse,
      method,
      documentName,
      items: results,
      errors: itemErrors.slice(0, 5),
    });
  } catch (_errRaw: unknown) {
    const err = (_errRaw ?? {}) as { message?: string; code?: string; status?: number; stack?: string; name?: string; details?: unknown };
    console.error("POST /api/admin/erp/push-stock error:", err);
    return NextResponse.json(
      { success: false, error: err.message || "Failed to push stock to ERPNext." },
      { status: 500 }
    );
  }
}
