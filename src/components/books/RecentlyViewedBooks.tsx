"use client";

import * as React from "react";
import Link from "next/link";
import { History } from "lucide-react";
import { BookCard, type BookCardData } from "@/components/books/BookCard";
import { useLanguage } from "@/context/LanguageContext";
import { allBooks } from "@/data/books";
import { resolveBookFrontCover } from "@/lib/book-images";
import { FEATURE_FLAGS, STORE_TUNABLES } from "@/lib/features";

const RECENTLY_VIEWED_KEY = "mk_recently_viewed";

export function recordRecentlyViewedSlug(slug: string): string[] {
  if (typeof window === "undefined" || !slug) return [];
  try {
    const raw = window.localStorage.getItem(RECENTLY_VIEWED_KEY);
    const prev = raw ? JSON.parse(raw) : [];
    const list: string[] = Array.isArray(prev)
      ? prev.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    const updated = [slug, ...list.filter((s) => s !== slug)].slice(
      0,
      STORE_TUNABLES.recentlyViewedMax
    );
    window.localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}

export function RecentlyViewedBooks({ currentSlug }: { currentSlug: string }) {
  const { locale } = useLanguage();
  const [recentBooks, setRecentBooks] = React.useState<BookCardData[]>([]);

  React.useEffect(() => {
    if (!FEATURE_FLAGS.recentlyViewedStrip) return;
    let active = true;

    const updatedSlugs = recordRecentlyViewedSlug(currentSlug);
    const displaySlugs = updatedSlugs.filter((s) => s !== currentSlug).slice(0, 4);
    if (displaySlugs.length === 0) {
      setRecentBooks([]);
      return;
    }

    const staticMatches: BookCardData[] = displaySlugs
      .map((slug) => allBooks.find((b) => b.slug === slug))
      .filter((b): b is NonNullable<typeof b> => Boolean(b))
      .map((b) => ({
        id: b.id,
        slug: b.slug,
        title: b.title,
        titleTa: b.titleTa,
        titleEn: b.titleEn,
        author: b.author,
        authorTa: b.authorTa,
        authorEn: b.authorEn,
        price: b.price,
        discountPrice: b.discountPrice,
        categoryTa: b.categoryTa,
        categoryEn: b.categoryEn,
        categorySlug: b.categorySlug,
        image: resolveBookFrontCover(b).url,
        coverIsFront: true,
        stock: b.stock,
        featured: b.featured,
      }));

    if (staticMatches.length > 0 && active) {
      setRecentBooks(staticMatches);
    }

    fetch("/api/books?limit=100")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.books)) return;
        const resolved = displaySlugs
          .map((slug) => data.books.find((b: import("@/lib/book-mappers").DbBookRow) => b?.slug === slug))
          .filter(Boolean)
          .map((b: import("@/lib/book-mappers").DbBookRow): BookCardData => {
            const cover = resolveBookFrontCover(b);
            return {
              id: String(b.id),
              slug: String(b.slug),
              title: b.title_ta || b.title || b.title_en || "",
              titleTa: b.title_ta || b.title || "",
              titleEn: b.title_en || b.title || "",
              author: b.author_ta || b.author || b.author_en || "",
              authorTa: b.author_ta || b.author || "",
              authorEn: b.author_en || b.author || "",
              price: Number(b.price),
              discountPrice: b.discount_price ? Number(b.discount_price) : undefined,
              categoryTa: b.categories?.name_ta || "வரலாறு",
              categoryEn: b.categories?.name_en || "History",
              categorySlug: b.categories?.slug || "history",
              image: cover.url,
              coverIsFront: cover.isFront,
              stock: Number(b.stock ?? 0),
              featured: Boolean(b.is_featured || b.featured),
            };
          });
        if (resolved.length > 0) {
          setRecentBooks(resolved);
        }
      })
      .catch(() => {
        // Static matches already set
      });

    return () => {
      active = false;
    };
  }, [currentSlug]);

  if (!FEATURE_FLAGS.recentlyViewedStrip || recentBooks.length === 0) {
    return null;
  }

  const isTa = locale === "ta";

  return (
    <section className="py-10 sm:py-12 border-t border-black/8 dark:border-white/10">
      <div className="flex items-center justify-between mb-5 gap-3">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-[#0A6847] dark:text-emerald-400 shrink-0" />
          <h2 className="text-lg sm:text-xl font-bold text-[#111111] dark:text-zinc-100 font-tamil">
            {isTa ? "சமீபத்தில் பார்த்த நூல்கள்" : "Recently Viewed Books"}
          </h2>
        </div>
        <Link
          href="/books"
          className="text-xs sm:text-sm font-bold text-[#0A6847] dark:text-emerald-400 hover:underline font-tamil min-h-[44px] flex items-center"
        >
          {isTa ? "நூல்கள் களஞ்சியம்" : "All Books"}
        </Link>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 sm:gap-6">
        {recentBooks.map((book) => (
          <BookCard key={book.id} book={book} locale={locale} variant="compact" />
        ))}
      </div>
    </section>
  );
}
