import assert from "node:assert/strict";
import test from "node:test";
import { ERPNextClient } from "../../src/lib/erp/erp-client.ts";
import { sanitizeHtml } from "../../src/lib/sanitize.ts";
import { adminAnnouncementCreateSchema, adminBookCreateSchema } from "../../src/lib/validators/admin.ts";

test("ERPNextClient.resolveWarehouse prefers company store warehouse and falls back cleanly", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            { name: "Finished Goods - MK", warehouse_name: "Finished Goods", company: "Methagu Kalanjiyam" },
            { name: "Stores - MK", warehouse_name: "Stores", company: "Methagu Kalanjiyam" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )) as typeof fetch;

    const client = new ERPNextClient({
      url: "https://erp.example.com",
      apiKey: "key",
      apiSecret: "sec",
      company: "Methagu Kalanjiyam",
      enabled: true,
    });

    const wh = await client.resolveWarehouse();
    assert.equal(wh, "Stores - MK");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ERPNextClient.pushStockReconciliation falls back to Material Receipt when Reconciliation is rejected", async () => {
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });
      if (url.includes("/api/resource/Stock Reconciliation")) {
        return new Response("Valuation rate required", { status: 417 });
      }
      if (url.includes("/api/resource/Stock Entry")) {
        return new Response(
          JSON.stringify({ data: { name: "MAT-STE-0001" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const client = new ERPNextClient({
      url: "https://erp.example.com",
      apiKey: "key",
      apiSecret: "sec",
      company: "Methagu Kalanjiyam",
      defaultWarehouse: "Stores - MK",
      enabled: true,
    });

    const res = await client.pushStockReconciliation({
      warehouse: "Stores - MK",
      items: [
        { item_code: "BK-1", qty: 5, valuation_rate: 150 },
        { item_code: "BK-2", qty: 0, valuation_rate: 100 },
      ],
    });

    assert.equal(res.method, "Material Receipt");
    assert.equal(res.document.name, "MAT-STE-0001");
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.stock_entry_type, "Material Receipt");
    assert.equal(calls[1].body.docstatus, 1);
    assert.equal(calls[1].body.items.length, 1);
    assert.equal(calls[1].body.items[0].t_warehouse, "Stores - MK");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ERPNextClient.createStockEntry submits Material Issue with s_warehouse", async () => {
  const originalFetch = globalThis.fetch;
  let capturedBody: Record<string, unknown> | null = null;
  try {
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
      return new Response(
        JSON.stringify({ data: { name: "MAT-STE-ISSUE-01" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const client = new ERPNextClient({
      url: "https://erp.example.com",
      apiKey: "key",
      apiSecret: "sec",
      company: "Methagu Kalanjiyam",
      enabled: true,
    });

    const doc = await client.createStockEntry({
      type: "Material Issue",
      warehouse: "Stores - MK",
      items: [{ item_code: "BK-1", qty: 2, basic_rate: 200 }],
    });

    assert.equal(doc.name, "MAT-STE-ISSUE-01");
    assert.equal(capturedBody.stock_entry_type, "Material Issue");
    assert.equal(capturedBody.docstatus, 1);
    assert.equal(capturedBody.items[0].s_warehouse, "Stores - MK");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("sanitizeHtml strips unquoted javascript:/data: URIs and <style> while preserving safe links", () => {
  const dirty =
    '<p><a href=javascript:alert(1)>x</a><a href="https://methagukalanjiyam.in/books">ok</a><video poster=javascript:alert(2)></video><style>body{color:red}</style></p>';
  const clean = sanitizeHtml(dirty);
  assert.ok(!clean.toLowerCase().includes("javascript:"), `Unexpected javascript: in ${clean}`);
  assert.ok(!clean.toLowerCase().includes("<style"), `Unexpected <style> in ${clean}`);
  assert.ok(clean.includes('href="https://methagukalanjiyam.in/books"'));
});

test("adminBookCreateSchema rejects javascript: in whatsapp_link and accepts https://wa.me", () => {
  const bad = adminBookCreateSchema.safeParse({
    title_en: "Test",
    title_ta: "சோதனை",
    author_en: "Author",
    author_ta: "ஆசிரியர்",
    price: 100,
    stock: 1,
    whatsapp_link: "javascript:alert(1)",
    cover_image_url: "https://example.com/c.webp",
    status: "published",
  });
  assert.equal(bad.success, false);

  const good = adminBookCreateSchema.safeParse({
    title_en: "Test",
    title_ta: "சோதனை",
    author_en: "Author",
    author_ta: "ஆசிரியர்",
    price: 100,
    stock: 1,
    whatsapp_link: "https://wa.me/916384654946",
    cover_image_url: "https://example.com/c.webp",
    status: "published",
  });
  assert.equal(good.success, true);
});

test("adminBookCreateSchema & adminAnnouncementCreateSchema reject javascript: and // protocol-relative URLs", () => {
  const badBookCover = adminBookCreateSchema.safeParse({
    title_en: "Test",
    title_ta: "சோதனை",
    author_en: "Author",
    author_ta: "ஆசிரியர்",
    price: 100,
    stock: 1,
    cover_image_url: "javascript:alert(1)",
    status: "published",
  });
  assert.equal(badBookCover.success, false);

  const badAnnouncement = adminAnnouncementCreateSchema.safeParse({
    date_label_en: "05 Dec 2026",
    title_en: "Notice",
    desc_en: "Details",
    link_url: "//evil.example.com/phish",
  });
  assert.equal(badAnnouncement.success, false);
});
