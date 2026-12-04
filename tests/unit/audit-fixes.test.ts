import assert from "node:assert/strict";
import test from "node:test";
import { ERPNextClient } from "../../src/lib/erp/erp-client.ts";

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
  const calls: Array<{ url: string; body: any }> = [];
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
  let capturedBody: any = null;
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
