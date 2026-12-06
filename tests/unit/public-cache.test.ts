import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("PERF_CACHE=off kill switch disables caching helper", async () => {
  const prev = process.env.PERF_CACHE;
  try {
    process.env.PERF_CACHE = "off";
    const { isPerfCacheEnabled } = await import("../../src/lib/public-cache");
    assert.equal(isPerfCacheEnabled(), false);
    process.env.PERF_CACHE = "on";
    assert.equal(isPerfCacheEnabled(), true);
  } finally {
    if (prev === undefined) delete process.env.PERF_CACHE;
    else process.env.PERF_CACHE = prev;
  }
});

test("every public cache tag is invalidated by its corresponding admin mutation route", () => {
  const mapping: Array<[string, string]> = [
    ["src/app/api/admin/books/route.ts", 'revalidateTag("books")'],
    ["src/app/api/admin/categories/route.ts", 'revalidateTag("categories")'],
    ["src/app/api/admin/settings/route.ts", 'revalidateTag("settings")'],
    ["src/app/api/admin/articles/route.ts", 'revalidateTag("blog_posts")'],
    ["src/app/api/admin/article-categories/route.ts", 'revalidateTag("article_categories")'],
    ["src/app/api/admin/announcements/route.ts", 'revalidateTag("announcements")'],
    ["src/app/api/admin/videos/route.ts", 'revalidateTag("videos")'],
    ["src/app/api/admin/supporters/route.ts", 'revalidateTag("supporters")'],
  ];
  for (const [relPath, expected] of mapping) {
    const src = fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
    assert.ok(src.includes(expected), `${relPath} must call ${expected}`);
  }
});
