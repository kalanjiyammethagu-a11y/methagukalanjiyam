/**
 * Search & Transliteration Normalization Utilities
 *
 * Provides tolerant matching for Tamil titles, English titles, authors,
 * and common Tanglish / phonetic variations (e.g. prabakaran <-> prabhakaran,
 * thileepan <-> tileepan <-> deelipan, methagu <-> metagu).
 */

/**
 * Normalizes text for resilient phonetic / Tanglish substring matching.
 */
export function normalizeSearchTerm(str: string): string {
  if (!str) return "";
  return str
    .toLowerCase()
    .trim()
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/gh/g, "g")
    .replace(/ph/g, "f")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/sh/g, "s")
    .replace(/zh/g, "l")
    .replace(/ch/g, "s")
    .replace(/[\-_—.,'"`()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Checks if a search query matches any of the given candidate fields,
 * supporting exact substring match, normalized phonetic match, and multi-word token matching.
 */
export function matchesSearchQuery(
  rawQuery: string,
  targetFields: (string | undefined | null)[]
): boolean {
  if (!rawQuery || !rawQuery.trim()) return true;
  const qRaw = rawQuery.toLowerCase().trim();
  const qNorm = normalizeSearchTerm(rawQuery);

  // 1. Check full query against all fields
  for (const field of targetFields) {
    if (!field) continue;
    const fRaw = field.toLowerCase();
    if (fRaw.includes(qRaw)) return true;

    const fNorm = normalizeSearchTerm(field);
    if (fNorm.includes(qNorm)) return true;
  }

  // 2. Multi-word query: check if all query tokens find a match
  const words = qRaw.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    const allWordsMatch = words.every((w) => {
      const wNorm = normalizeSearchTerm(w);
      return targetFields.some((field) => {
        if (!field) return false;
        return (
          field.toLowerCase().includes(w) ||
          normalizeSearchTerm(field).includes(wNorm)
        );
      });
    });
    if (allWordsMatch) return true;
  }

  return false;
}

export type CatalogSortOption = "relevance" | "newest" | "price-low" | "price-high" | "name";
export type CatalogPriceRange = "all" | "under200" | "200to500" | "over500";
export type CatalogLangFilter = "all" | "ta" | "en";

export interface SearchableCatalogBook {
  title: string;
  titleTa?: string;
  titleEn: string;
  author: string;
  authorEn: string;
  categoryTa: string;
  categoryEn: string;
  categorySlug?: string;
  price: number;
  discountPrice?: number | null;
  stock: number;
  featured?: boolean;
  createdAt?: string | null;
  language?: string | null;
}

export interface CatalogFilterOptions {
  query?: string;
  category?: string;
  bestSellersOnly?: boolean;
  inStockOnly?: boolean;
  priceRange?: CatalogPriceRange;
  lang?: CatalogLangFilter;
  sortBy?: CatalogSortOption;
}

const TAMIL_SCRIPT_REGEX = /[\u0B80-\u0BFF]/;

/**
 * Infers the primary edition language ("ta" or "en") for catalog filtering.
 */
export function inferBookLanguage(book: {
  language?: string | null;
  title?: string | null;
  titleTa?: string | null;
}): "ta" | "en" {
  const explicit = (book.language || "").trim().toLowerCase();
  if (explicit === "en" || explicit === "english") return "en";
  if (explicit === "ta" || explicit === "tamil") return "ta";

  const tamilSample = `${book.titleTa || ""} ${book.title || ""}`.trim();
  return TAMIL_SCRIPT_REGEX.test(tamilSample) ? "ta" : "en";
}

function getEffectiveBookPrice(book: { price: number; discountPrice?: number | null }): number {
  const base = Number(book.price) || 0;
  if (book.discountPrice !== null && book.discountPrice !== undefined && Number.isFinite(Number(book.discountPrice))) {
    return Number(book.discountPrice);
  }
  return base;
}

/**
 * Filters and sorts catalog books deterministically across query, category, stock, price, language, and sort mode.
 */
export function filterAndSortBooks<T extends SearchableCatalogBook>(
  sourceBooks: readonly T[],
  options: CatalogFilterOptions = {}
): T[] {
  const {
    query = "",
    category = "all",
    bestSellersOnly = false,
    inStockOnly = false,
    priceRange = "all",
    lang = "all",
    sortBy = "relevance",
  } = options;

  let books = sourceBooks.map((item, idx) => ({ item, idx }));

  if (query.trim()) {
    books = books.filter(({ item }) =>
      matchesSearchQuery(query, [
        item.title,
        item.titleEn,
        item.author,
        item.authorEn,
        item.categoryTa,
        item.categoryEn,
      ])
    );
  }

  if (category && category !== "all") {
    const target = category.toLowerCase();
    books = books.filter(({ item }) => {
      const cat = (item.categoryTa || "").toLowerCase();
      const catEn = (item.categoryEn || "").toLowerCase();
      return (
        item.categorySlug === category ||
        cat.includes(target) ||
        catEn.includes(target)
      );
    });
  }

  if (bestSellersOnly) {
    books = books.filter(({ item }) => Boolean(item.featured));
  }

  if (inStockOnly) {
    books = books.filter(({ item }) => Number(item.stock ?? 0) > 0);
  }

  if (priceRange !== "all") {
    books = books.filter(({ item }) => {
      const effectivePrice = getEffectiveBookPrice(item);
      if (priceRange === "under200") return effectivePrice <= 200;
      if (priceRange === "200to500") return effectivePrice > 200 && effectivePrice <= 500;
      if (priceRange === "over500") return effectivePrice > 500;
      return true;
    });
  }

  if (lang !== "all") {
    books = books.filter(({ item }) => inferBookLanguage(item) === lang);
  }

  switch (sortBy) {
    case "price-low":
      books.sort((a, b) => getEffectiveBookPrice(a.item) - getEffectiveBookPrice(b.item));
      break;
    case "price-high":
      books.sort((a, b) => getEffectiveBookPrice(b.item) - getEffectiveBookPrice(a.item));
      break;
    case "name":
      books.sort((a, b) => a.item.title.localeCompare(b.item.title, "ta"));
      break;
    case "newest":
      books.sort((a, b) => {
        const tsA = a.item.createdAt ? Date.parse(a.item.createdAt) : NaN;
        const tsB = b.item.createdAt ? Date.parse(b.item.createdAt) : NaN;
        if (Number.isFinite(tsA) && Number.isFinite(tsB) && tsA !== tsB) {
          return tsB - tsA;
        }
        if (Number.isFinite(tsB) && !Number.isFinite(tsA)) return 1;
        if (Number.isFinite(tsA) && !Number.isFinite(tsB)) return -1;
        return a.idx - b.idx;
      });
      break;
    case "relevance":
    default:
      books.sort((a, b) => {
        const featDiff = (b.item.featured ? 1 : 0) - (a.item.featured ? 1 : 0);
        return featDiff !== 0 ? featDiff : a.idx - b.idx;
      });
      break;
  }

  return books.map(({ item }) => item);
}

/**
 * Filters category pills to only categories that have at least one published book.
 */
export function filterNonEmptyCategories<T extends { slug: string }>(
  categories: T[],
  books: Array<{ categorySlug?: string | null }>
): T[] {
  const activeSlugs = new Set(
    books.map((b) => String(b.categorySlug || "").trim().toLowerCase()).filter(Boolean)
  );
  return categories.filter((c) => activeSlugs.has(c.slug.trim().toLowerCase()));
}
