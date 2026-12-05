import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

test("middleware disables CDN edge caching on dynamic storefront pages", () => {
  const mw = fs.readFileSync(path.resolve("src/middleware.ts"), "utf8");
  assert.ok(mw.includes('pathname === "/privacy" || pathname === "/certificate"'));
  assert.ok(mw.includes('response.headers.set("CDN-Cache-Control", "no-store")'));
});

test("public catalog APIs disable stale CDN caching for instant CRUD reflection", () => {
  const booksApi = fs.readFileSync(path.resolve("src/app/api/books/route.ts"), "utf8");
  const catsApi = fs.readFileSync(path.resolve("src/app/api/categories/route.ts"), "utf8");
  assert.ok(booksApi.includes('"private, no-cache, no-store, max-age=0, must-revalidate"'));
  assert.ok(!booksApi.includes("s-maxage=60"));
  assert.ok(catsApi.includes('"private, no-cache, no-store, max-age=0, must-revalidate"'));
  assert.ok(!catsApi.includes("s-maxage=300"));
});

test("all admin content mutation routes call revalidatePath", () => {
  const routes = [
    "src/app/api/admin/books/route.ts",
    "src/app/api/admin/categories/route.ts",
    "src/app/api/admin/articles/route.ts",
    "src/app/api/admin/article-categories/route.ts",
    "src/app/api/admin/announcements/route.ts",
    "src/app/api/admin/supporters/route.ts",
    "src/app/api/admin/videos/route.ts",
    "src/app/api/admin/settings/route.ts",
  ];
  for (const r of routes) {
    const src = fs.readFileSync(path.resolve(r), "utf8");
    assert.ok(src.includes("revalidatePath("), `${r} must call revalidatePath`);
  }
});
