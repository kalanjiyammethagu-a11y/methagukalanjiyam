"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { Search, X, CornerDownLeft, ArrowRight, MessageCircle } from "lucide-react";
import { allBooks, type BookItem } from "@/data/books";
import { formatINR } from "@/lib/utils";
import { useLanguage } from "@/context/LanguageContext";
import { matchesSearchQuery } from "@/lib/search";
import { resolveBookFrontCover } from "@/lib/book-images";
import { resolveBilingualPair } from "@/lib/i18n";
import { FEATURE_FLAGS } from "@/lib/features";
import { getGeneralWhatsAppUrl } from "@/lib/whatsapp";

interface SearchBarProps {
  isOpen: boolean;
  onClose: () => void;
}

export function SearchBar({ isOpen, onClose }: SearchBarProps) {
  const router = useRouter();
  const { locale } = useLanguage();
  const isTa = locale === "ta";

  const [query, setQuery] = React.useState("");
  const [searchableBooks, setSearchableBooks] = React.useState<BookItem[]>(allBooks);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const modalRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch("/api/books?limit=100")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !Array.isArray(data?.books) || data.books.length === 0) return;
        const mapped: BookItem[] = data.books.map((b: import("@/lib/book-mappers").DbBookRow) => {
          const staticMatch = allBooks.find((sb) => sb.slug === b.slug);
          const cover = resolveBookFrontCover(b, staticMatch?.image);
          const titlePair = resolveBilingualPair({
            en: b.title_en || staticMatch?.titleEn,
            ta: b.title_ta,
            legacy: b.title,
          });
          const authorPair = resolveBilingualPair({
            en: b.author_en || staticMatch?.authorEn,
            ta: b.author_ta,
            legacy: b.author,
          });
          return {
            ...(staticMatch || ({} as BookItem)),
            id: String(b.id),
            slug: b.slug,
            title: titlePair.ta || b.title || staticMatch?.title || "",
            titleEn: titlePair.en || staticMatch?.titleEn || b.title || "",
            author: authorPair.ta || b.author || staticMatch?.author || "",
            authorEn: authorPair.en || staticMatch?.authorEn || b.author || "",
            price: Number(b.price),
            discountPrice: b.discount_price ? Number(b.discount_price) : staticMatch?.discountPrice,
            categoryTa: b.categories?.name_ta || staticMatch?.categoryTa || "வரலாறு",
            categoryEn: b.categories?.name_en || staticMatch?.categoryEn || "History",
            categorySlug: b.categories?.slug || staticMatch?.categorySlug || "history",
            image: cover.url,
            stock: Number(b.stock ?? 0),
            descriptionTa: b.description_ta || b.description || staticMatch?.descriptionTa || "",
            descriptionEn: b.description_en || b.description || staticMatch?.descriptionEn || "",
          };
        });
        setSearchableBooks(mapped);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen]);

  const matchingBooks = React.useMemo(() => {
    if (!query.trim()) return [];
    return searchableBooks
      .filter((b) =>
        matchesSearchQuery(query, [
          b.title,
          b.titleEn,
          b.author,
          b.authorEn,
          b.categoryTa,
          b.categoryEn,
          b.descriptionTa,
          b.descriptionEn,
        ])
      )
      .slice(0, 4);
  }, [query, searchableBooks]);

  React.useEffect(() => {
    if (isOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";

      const timer = setTimeout(() => inputRef.current?.focus(), 60);

      const handleKeyDown = (e: KeyboardEvent) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "k") {
          e.preventDefault();
          onClose();
        }
        if (e.key === "Escape") {
          onClose();
        }

        // Focus trap
        if (e.key === "Tab" && modalRef.current) {
          const focusables = modalRef.current.querySelectorAll<HTMLElement>(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
          );
          if (focusables.length === 0) return;

          const firstEl = focusables[0];
          const lastEl = focusables[focusables.length - 1];
          if (!firstEl || !lastEl) return;

          if (e.shiftKey && document.activeElement === firstEl) {
            e.preventDefault();
            lastEl.focus();
          } else if (!e.shiftKey && document.activeElement === lastEl) {
            e.preventDefault();
            firstEl.focus();
          }
        }
      };

      window.addEventListener("keydown", handleKeyDown);
      return () => {
        clearTimeout(timer);
        document.body.style.overflow = originalOverflow;
        window.removeEventListener("keydown", handleKeyDown);
      };
    } else {
      setQuery("");
    }
    return undefined;
  }, [isOpen, onClose]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) {
      router.push(`/books?q=${encodeURIComponent(query.trim())}`);
      onClose();
    }
  };

  const quickCategories = [
    { labelTa: "வரலாறு", labelEn: "History", slug: "history" },
    { labelTa: "நினைவுகள்", labelEn: "Memoirs", slug: "memoirs" },
    { labelTa: "ஆவணத் தொகுப்பு", labelEn: "Archives", slug: "archives" },
    { labelTa: "வாழ்க்கை வரலாறு", labelEn: "Biographies", slug: "biographies" },
    { labelTa: "அரசியல்", labelEn: "Political", slug: "political" },
  ];

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isTa ? "நூல்கள் தேடல்" : "Search Books"}
      className="fixed inset-0 z-[var(--z-modal)] max-h-[100dvh] overflow-y-auto flex items-start justify-center pt-16 sm:pt-24 px-4"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Spotlight Modal */}
      <div
        ref={modalRef}
        className="relative w-full max-w-2xl bg-white dark:bg-[#1F1F23] rounded-2xl border border-black/10 dark:border-white/15 shadow-2xl overflow-hidden z-10 max-h-[85dvh] flex flex-col"
      >
        {/* Search Input Bar */}
        <form
          onSubmit={handleSearchSubmit}
          className="relative flex items-center px-4 border-b border-black/10 dark:border-white/10 rounded-t-2xl focus-within:ring-2 focus-within:ring-inset focus-within:ring-[#0A6847]/45 dark:focus-within:ring-emerald-400/45 transition-shadow"
        >
          <label htmlFor="search-dialog-input" className="sr-only">
            {isTa ? "நூல்களைத் தேடுக (Search books)" : "Search books"}
          </label>
          <Search className="h-5 w-5 text-[#0A6847] dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <input
            id="search-dialog-input"
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isTa
                ? "நூலின் பெயர், ஆசிரியர், அல்லது Tanglish-இல் தேடுக..."
                : "Search book title, author, or keyword..."
            }
            aria-label={isTa ? "நூலின் பெயர் அல்லது ஆசிரியரைத் தேடுக" : "Search books or author"}
            className={`no-focus-outline w-full h-14 px-3 text-base text-[#111111] dark:text-zinc-100 placeholder:text-[#555555] dark:placeholder:text-zinc-400 bg-transparent focus:outline-none ${
              isTa ? "font-tamil" : "font-sans"
            }`}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label={isTa ? "தேடலை அழிக்கவும்" : "Clear search query"}
              className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl flex items-center justify-center text-[#555555] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              aria-label={isTa ? "தேடல் பெட்டியை மூடுக" : "Close search dialog"}
              className="text-xs text-[#555555] dark:text-zinc-400 hover:text-[#111111] dark:hover:text-zinc-200 font-mono px-2.5 py-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              ESC
            </button>
          )}
        </form>

        {/* Live Search Results or Quick Categories */}
        {query.trim() ? (
          <div className="p-4 space-y-3 max-h-80 overflow-y-auto">
            <span className={`text-xs font-bold text-[#444444] dark:text-zinc-300 uppercase tracking-wider block ${isTa ? "font-tamil" : "font-sans"}`}>
              {isTa ? "பொருத்தமான நூல்கள்" : "Matching Books"} ({matchingBooks.length})
            </span>
            {matchingBooks.length > 0 ? (
              <div className="space-y-2">
                {matchingBooks.map((b) => (
                  <Link
                    key={b.id}
                    href={`/books/${b.slug}`}
                    onClick={onClose}
                    className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#0A6847]/5 dark:hover:bg-emerald-500/10 border border-transparent hover:border-[#0A6847]/20 dark:hover:border-emerald-500/30 transition-all group min-h-[48px]"
                  >
                    <div className="flex items-center gap-3">
                      <div className="relative w-10 aspect-[3/4] rounded-md overflow-hidden bg-black/5 dark:bg-white/10 shrink-0 border border-black/10 dark:border-white/15">
                        <Image
                          src={b.image}
                          alt={isTa ? b.title : b.titleEn}
                          fill
                          sizes="40px"
                          className="object-cover"
                        />
                      </div>
                      <div className="space-y-0.5">
                        <h4 className={`text-xs sm:text-sm font-bold text-[#111111] dark:text-zinc-100 group-hover:text-[#0A6847] dark:group-hover:text-emerald-400 transition-colors line-clamp-1 ${isTa ? "font-tamil" : "font-sans"}`}>
                          {isTa ? b.title : b.titleEn}
                        </h4>
                        <p className={`text-[11px] text-[#555555] dark:text-zinc-400 ${isTa ? "font-tamil" : "font-sans"}`}>
                          {isTa ? b.author : b.authorEn} •{" "}
                          <span className="font-semibold text-[#0A6847] dark:text-emerald-400 font-mono">
                            {formatINR(b.price)}
                          </span>
                        </p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-[#666666] dark:text-zinc-400 group-hover:text-[#0A6847] dark:group-hover:text-emerald-400 group-hover:translate-x-1 transition-all" />
                  </Link>
                ))}
              </div>
            ) : (
              <div className={`py-4 space-y-4 ${isTa ? "font-tamil" : "font-sans"}`}>
                <div className="text-center space-y-2.5 px-2">
                  <p className="text-xs font-medium text-[#555555] dark:text-zinc-300">
                    {isTa
                      ? `“${query}” என்ற பெயரில் எந்த நூலும் பொருந்தவில்லை.`
                      : `No books match “${query}”.`}
                  </p>
                  {FEATURE_FLAGS.searchNoResultsFallback && (
                    <a
                      href={getGeneralWhatsAppUrl(
                        `வணக்கம் மேதகு களஞ்சியம், நான் "${query.trim()}" என்ற நூலைத் தேடுகிறேன். இந்த நூல் இருப்பில் உள்ளதா?`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-[#0A6847] hover:bg-[#085237] text-white text-xs font-bold shadow-xs transition-colors"
                    >
                      <MessageCircle className="h-4 w-4 shrink-0" />
                      <span>
                        {isTa
                          ? "WhatsApp-ல் இந்த நூலைப் பற்றி கேட்க"
                          : "Ask about this book on WhatsApp"}
                      </span>
                    </a>
                  )}
                </div>

                {FEATURE_FLAGS.searchNoResultsFallback && searchableBooks.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-black/10 dark:border-white/10">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[#555555] dark:text-zinc-400">
                      {isTa ? "பிரபலமான நூல்கள்" : "Popular Archive Titles"}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {searchableBooks
                        .filter((b) => (b.stock ?? 0) > 0)
                        .slice(0, 4)
                        .map((b) => {
                          const cover = resolveBookFrontCover(b);
                          return (
                            <Link
                              key={b.id}
                              href={`/books/${b.slug}`}
                              onClick={onClose}
                              className="flex items-center gap-2.5 p-2 rounded-xl border border-black/8 dark:border-white/10 hover:bg-[#0A6847]/8 dark:hover:bg-emerald-500/15 transition-colors min-h-[44px]"
                            >
                              <div className="relative h-10 w-8 rounded overflow-hidden shrink-0 border border-black/10">
                                <Image
                                  src={cover.url}
                                  alt={isTa ? b.title : b.titleEn}
                                  fill
                                  sizes="32px"
                                  className="object-cover"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-[#111111] dark:text-zinc-100 truncate">
                                  {isTa ? b.title : b.titleEn}
                                </p>
                                <p className="text-[11px] font-semibold text-[#0A6847] dark:text-emerald-400 font-mono">
                                  {formatINR(b.discountPrice ?? b.price)}
                                </p>
                              </div>
                            </Link>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 bg-black/[0.02] dark:bg-white/[0.03] space-y-3">
            <span className={`text-xs font-bold text-[#444444] dark:text-zinc-300 uppercase tracking-wider block ${isTa ? "font-tamil" : "font-sans"}`}>
              {isTa ? "விரைவுப் பிரிவுகள்" : "Quick Categories"}
            </span>
            <div className="flex flex-wrap gap-2">
              {quickCategories.map((cat) => (
                <button
                  key={cat.slug}
                  type="button"
                  onClick={() => {
                    router.push(`/books?category=${cat.slug}`);
                    onClose();
                  }}
                  className={`min-h-[44px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-black/10 dark:border-white/15 hover:border-[#0A6847] dark:hover:border-emerald-400 hover:text-[#0A6847] dark:hover:text-emerald-400 text-xs font-semibold text-[#222222] dark:text-zinc-100 transition-all active:scale-95 motion-reduce:active:scale-100 cursor-pointer shadow-2xs ${
                    isTa ? "font-tamil" : "font-sans"
                  }`}
                >
                  {isTa ? cat.labelTa : cat.labelEn}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Footer Hint */}
        <div className="px-4 py-3 bg-black/[0.03] dark:bg-white/[0.04] border-t border-black/8 dark:border-white/10 flex items-center justify-between text-xs text-[#555555] dark:text-zinc-400">
          <span className={isTa ? "font-tamil" : "font-sans"}>
            {isTa ? "முழு நூல்களையும் காண Enter அழுத்தவும்" : "Press Enter to see all catalog results"}
          </span>
          <div className="flex items-center gap-1 font-mono">
            <CornerDownLeft className="h-4 w-4" />
            <span>Enter</span>
          </div>
        </div>
      </div>
    </div>
  );
}
