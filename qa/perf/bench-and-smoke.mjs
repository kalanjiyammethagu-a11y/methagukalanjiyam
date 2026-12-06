import fs from "node:fs";
import path from "node:path";

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT_DIR = process.env.OUT_DIR || "qa/perf/baseline";

function stats(arr) {
  const sorted = [...arr].sort((a, b) => a - b);
  const min = sorted[0] ?? 0;
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
  return {
    min: Number(min.toFixed(2)),
    median: Number(median.toFixed(2)),
    p95: Number(p95.toFixed(2)),
  };
}

async function timedFetch(url) {
  const t0 = performance.now();
  const res = await fetch(url, { redirect: "manual" });
  const text = await res.text();
  const ms = performance.now() - t0;
  return { status: res.status, ms, text, headers: Object.fromEntries(res.headers.entries()) };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const endpoints = [
    "/",
    "/books",
    "/blog",
    "/videos",
    "/supporters",
    "/api/health",
    "/api/books",
    "/api/categories",
    "/api/settings/public",
  ];

  // Warmup 1 request
  for (const ep of endpoints) {
    await timedFetch(`${BASE}${ep}`).catch(() => {});
  }

  const seqResults = {};
  for (const ep of endpoints) {
    const times = [];
    let lastStatus = 0;
    let lastHeaders = {};
    for (let i = 0; i < 20; i++) {
      const r = await timedFetch(`${BASE}${ep}`);
      times.push(r.ms);
      lastStatus = r.status;
      lastHeaders = r.headers;
    }
    seqResults[ep] = {
      status: lastStatus,
      ...stats(times),
      cacheControl: lastHeaders["cache-control"] || "",
    };
  }

  // Top 3 slowest by p95 for 50-concurrent test
  const top3 = Object.entries(seqResults)
    .sort((a, b) => b[1].p95 - a[1].p95)
    .slice(0, 3)
    .map(([ep]) => ep);

  const concResults = {};
  for (const ep of top3) {
    const runs = await Promise.all(Array.from({ length: 50 }, () => timedFetch(`${BASE}${ep}`)));
    concResults[ep] = {
      ok: runs.filter((r) => r.status >= 200 && r.status < 400).length,
      ...stats(runs.map((r) => r.ms)),
    };
  }

  // Admin 401 checks
  const adminEndpoints = [
    "/api/admin/books",
    "/api/admin/orders",
    "/api/admin/dashboard",
    "/api/admin/categories",
    "/api/admin/articles",
    "/api/admin/videos",
    "/api/admin/supporters",
  ];
  const adminAuthChecks = {};
  for (const ep of adminEndpoints) {
    const r = await timedFetch(`${BASE}${ep}`);
    adminAuthChecks[ep] = r.status;
  }

  // Characterization snapshots (API top-level keys + item counts, page titles/h1)
  const snapshots = {};
  for (const ep of ["/api/books", "/api/categories", "/api/settings/public"]) {
    const r = await timedFetch(`${BASE}${ep}`);
    try {
      const json = JSON.parse(r.text);
      snapshots[ep] = {
        status: r.status,
        keys: Object.keys(json).sort(),
        booksCount: Array.isArray(json.books) ? json.books.length : undefined,
        categoriesCount: Array.isArray(json.categories) ? json.categories.length : undefined,
      };
    } catch {
      snapshots[ep] = { status: r.status, parseError: true };
    }
  }
  for (const ep of ["/", "/books", "/blog", "/videos", "/supporters"]) {
    const r = await timedFetch(`${BASE}${ep}`);
    const titleMatch = r.text.match(/<title[^>]*>([^<]*)<\/title>/i);
    const h1Match = r.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    snapshots[ep] = {
      status: r.status,
      title: titleMatch ? titleMatch[1].trim() : "",
      h1Text: h1Match ? h1Match[1].replace(/<[^>]+>/g, "").trim() : "",
    };
  }

  const output = { seqResults, concResults, adminAuthChecks, snapshots };
  fs.writeFileSync(path.join(OUT_DIR, "api-bench.json"), JSON.stringify(output, null, 2));

  console.log("=== SEQUENTIAL (20 runs) ===");
  for (const [ep, s] of Object.entries(seqResults)) {
    console.log(`${ep.padEnd(24)} status=${s.status} min=${s.min}ms median=${s.median}ms p95=${s.p95}ms cc="${s.cacheControl}"`);
  }
  console.log("\n=== CONCURRENT (50 runs, top 3 slowest) ===");
  for (const [ep, s] of Object.entries(concResults)) {
    console.log(`${ep.padEnd(24)} ok=${s.ok}/50 min=${s.min}ms median=${s.median}ms p95=${s.p95}ms`);
  }
  console.log("\n=== ADMIN 401 CHECKS ===");
  console.log(JSON.stringify(adminAuthChecks));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
