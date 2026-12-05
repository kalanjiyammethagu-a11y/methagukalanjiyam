import assert from "node:assert/strict";
import test from "node:test";
import {
  filterAndSortBooks,
  inferBookLanguage,
  type SearchableCatalogBook,
} from "../../src/lib/search.ts";

const sampleBooks: (SearchableCatalogBook & { id: string })[] = [
  {
    id: "1",
    title: "கட்டுநாயக்கா தாக்குதல் வெற்றி",
    titleEn: "Katunayake Air Base Victory",
    author: "மேதகு களஞ்சியம்",
    authorEn: "Methagu Kalanjiyam",
    categoryTa: "வரலாறு",
    categoryEn: "History",
    categorySlug: "history",
    price: 450,
    discountPrice: 380,
    stock: 8,
    featured: true,
    createdAt: "2026-07-01T10:00:00Z",
  },
  {
    id: "2",
    title: "நெஞ்சுரம்",
    titleEn: "Nenjuram — Fortitude of Spirit",
    author: "தீபன்",
    authorEn: "Theepan",
    categoryTa: "நினைவுக் குறிப்பு",
    categoryEn: "Memoirs",
    categorySlug: "memoirs",
    price: 180,
    discountPrice: null,
    stock: 0,
    featured: false,
    createdAt: "2026-08-05T10:00:00Z",
  },
  {
    id: "3",
    title: "Archives of Jaffna Library",
    titleTa: "Archives of Jaffna Library",
    titleEn: "Archives of Jaffna Library",
    author: "S. Raj",
    authorEn: "S. Raj",
    categoryTa: "ஆவணத் தொகுப்பு",
    categoryEn: "Archives",
    categorySlug: "archives",
    price: 650,
    discountPrice: 590,
    stock: 12,
    featured: false,
    createdAt: "2026-08-10T10:00:00Z",
  },
];

test("filterAndSortBooks handles in-stock, price brackets, language detection, and newest sort", () => {
  assert.equal(inferBookLanguage(sampleBooks[0]), "ta");
  assert.equal(inferBookLanguage(sampleBooks[2]), "en");

  const inStockOnly = filterAndSortBooks(sampleBooks, { inStockOnly: true });
  assert.deepEqual(
    inStockOnly.map((b) => b.id),
    ["1", "3"]
  );

  const under200 = filterAndSortBooks(sampleBooks, { priceRange: "under200" });
  assert.deepEqual(
    under200.map((b) => b.id),
    ["2"]
  );

  const range200to500 = filterAndSortBooks(sampleBooks, { priceRange: "200to500" });
  assert.deepEqual(
    range200to500.map((b) => b.id),
    ["1"]
  );

  const englishOnly = filterAndSortBooks(sampleBooks, { lang: "en" });
  assert.deepEqual(
    englishOnly.map((b) => b.id),
    ["3"]
  );

  const newestFirst = filterAndSortBooks(sampleBooks, { sortBy: "newest" });
  assert.deepEqual(
    newestFirst.map((b) => b.id),
    ["3", "2", "1"]
  );
});

test("filterNonEmptyCategories hides categories with zero published books", async () => {
  const { filterNonEmptyCategories } = await import("../../src/lib/search.ts");
  const cats = [
    { slug: "history", labelEn: "History" },
    { slug: "cv", labelEn: "cv" },
    { slug: "memoirs", labelEn: "Memoirs" },
  ];
  const filtered = filterNonEmptyCategories(cats, sampleBooks);
  assert.deepEqual(
    filtered.map((c) => c.slug),
    ["history", "memoirs"]
  );
});
