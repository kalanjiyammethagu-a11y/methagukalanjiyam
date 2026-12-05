import type { BookItem } from "@/data/books";
import { normalizeGalleryImages, resolveBookFrontCover } from "@/lib/book-images";
import { resolveBilingualPair } from "@/lib/i18n";

export interface DbBookRow {
  id: string;
  slug: string;
  title?: string | null;
  title_ta?: string | null;
  title_en?: string | null;
  titleTa?: string | null;
  titleEn?: string | null;
  author?: string | null;
  author_ta?: string | null;
  author_en?: string | null;
  authorTa?: string | null;
  authorEn?: string | null;
  price?: number | string | null;
  discount_price?: number | string | null;
  stock?: number | null;
  cover_image_url?: string | null;
  cover_front?: string | null;
  cover_image_path?: string | null;
  cover_back?: string | null;
  cover_alt_en?: string | null;
  cover_alt_ta?: string | null;
  gallery_images?: unknown;
  category_id?: string | null;
  categories?: { id?: string; name_ta?: string | null; name_en?: string | null; slug?: string | null } | null;
  category_slug?: string | null;
  categorySlug?: string | null;
  category_ta?: string | null;
  categoryTa?: string | null;
  category_en?: string | null;
  categoryEn?: string | null;
  discountPrice?: number | null;
  coverAltEn?: string | null;
  coverAltTa?: string | null;
  view_count?: number | null;
  year?: string | number | null;
  description?: string | null;
  description_ta?: string | null;
  description_en?: string | null;
  isbn?: string | null;
  pages?: number | null;
  weight_grams?: number | null;
  publication_year?: number | null;
  published_year?: number | null;
  publisher?: string | null;
  publisher_en?: string | null;
  publisher_ta?: string | null;
  quote_en?: string | null;
  quote_ta?: string | null;
  format?: string | null;
  language?: string | null;
  is_featured?: boolean | null;
  featured?: boolean | null;
  is_new?: boolean | null;
  is_new_coming?: boolean | null;
  is_coming_soon?: boolean | null;
  show_on_home?: boolean | null;
  sort_order?: number | null;
  status?: string | null;
  whatsapp_link?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/**
 * Shared DB-row -> BookItem mapper with front-cover primacy and EN/TA bilingual resolution.
 */
export function mapDbBookToBookItem(
  b: DbBookRow,
  staticFallback?: BookItem
): BookItem & { whatsappLink?: string | null } {
  const titlePair = resolveBilingualPair({
    en: b.title_en ?? staticFallback?.titleEn,
    ta: b.title_ta ?? staticFallback?.titleTa ?? staticFallback?.title,
    legacy: b.title,
  });

  const authorPair = resolveBilingualPair({
    en: b.author_en ?? staticFallback?.authorEn,
    ta: b.author_ta ?? staticFallback?.authorTa ?? staticFallback?.author,
    legacy: b.author,
  });

  const descPair = resolveBilingualPair({
    en: b.description_en ?? staticFallback?.descriptionEn,
    ta: b.description_ta ?? staticFallback?.descriptionTa,
    legacy: b.description,
  });

  const publisherPair = resolveBilingualPair({
    en: b.publisher_en ?? staticFallback?.publisherEn,
    ta: b.publisher_ta ?? staticFallback?.publisher,
    legacy: b.publisher || "மேதகு களஞ்சியம்",
  });

  const quotePair = resolveBilingualPair({
    en: b.quote_en ?? staticFallback?.quoteEn,
    ta: b.quote_ta ?? staticFallback?.quoteTa,
    legacy: undefined,
  });

  const cover = resolveBookFrontCover(b, staticFallback?.image);
  const galleryImages = normalizeGalleryImages(
    b.gallery_images,
    b.cover_back,
    cover.url
  );

  return {
    id: b.id,
    slug: b.slug,
    title: titlePair.ta || titlePair.en || b.title || "",
    titleTa: titlePair.ta || staticFallback?.titleTa || staticFallback?.title || "",
    titleEn: titlePair.en || staticFallback?.titleEn || b.title || "",
    author: authorPair.ta || authorPair.en || b.author || "",
    authorTa: authorPair.ta || staticFallback?.authorTa || staticFallback?.author || "",
    authorEn: authorPair.en || staticFallback?.authorEn || b.author || "",
    price: Number(b.price),
    discountPrice: b.discount_price ? Number(b.discount_price) : null,
    stock: Number(b.stock ?? staticFallback?.stock ?? 10),
    categorySlug: (b.categories?.slug || staticFallback?.categorySlug || "history") as BookItem["categorySlug"],
    categoryTa: b.categories?.name_ta || staticFallback?.categoryTa || "வரலாறு",
    categoryEn: b.categories?.name_en || staticFallback?.categoryEn || "History",
    image: cover.url,
    coverIsFront: cover.isFront,
    coverAltEn: b.cover_alt_en || staticFallback?.coverAltEn || undefined,
    coverAltTa: b.cover_alt_ta || staticFallback?.coverAltTa || undefined,
    galleryImages: galleryImages.length > 0 ? galleryImages : staticFallback?.galleryImages,
    featured: Boolean(b.is_featured ?? staticFallback?.featured),
    isNewComing: Boolean(b.is_new_coming ?? staticFallback?.isNewComing),
    showOnHome: b.show_on_home ?? staticFallback?.showOnHome ?? true,
    pages: b.pages || staticFallback?.pages,
    year: String(b.published_year || b.publication_year || staticFallback?.year || "2024"),
    format: b.format || staticFallback?.format || "Paper Back",
    language: b.language || staticFallback?.language || "தமிழ்",
    publisher: publisherPair.ta || "மேதகு களஞ்சியம்",
    publisherEn: publisherPair.en || "Methagu Kalanjiyam",
    isbn: b.isbn || staticFallback?.isbn,
    descriptionTa: descPair.ta || staticFallback?.descriptionTa || "",
    descriptionEn: descPair.en || staticFallback?.descriptionEn || "",
    quoteTa: quotePair.ta || staticFallback?.quoteTa,
    quoteEn: quotePair.en || staticFallback?.quoteEn,
    whatsappLink: b.whatsapp_link || null,
  };
}
