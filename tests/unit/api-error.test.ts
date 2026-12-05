import assert from "node:assert/strict";
import test from "node:test";
import { apiErrorResponse } from "@/lib/api-error";

test("apiErrorResponse never leaks internal DB, ERP, secret, or stack details in response body", async () => {
  const internalError = new Error(
    "relation \"public.orders\" violates constraint; password=supersecret; host=10.0.0.5"
  );
  internalError.stack = "Error: internal\n    at Object.<anonymous> (M:\\secret\\path.ts:42:5)";

  const res = apiErrorResponse("POST /api/admin/orders", internalError, 500);
  assert.equal(res.status, 500);

  const bodyText = await res.text();
  const parsed = JSON.parse(bodyText);

  assert.deepEqual(parsed, { error: "Internal server error" });
  assert.equal(bodyText.includes("public.orders"), false);
  assert.equal(bodyText.includes("supersecret"), false);
  assert.equal(bodyText.includes("10.0.0.5"), false);
  assert.equal(bodyText.includes("path.ts"), false);
});
