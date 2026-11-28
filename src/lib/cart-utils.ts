export interface CartItem {
  id: string;
  title: string;
  titleEn: string;
  author: string;
  authorEn: string;
  price: number;
  image: string;
  slug: string;
  quantity: number;
  maxStock: number;
}

export const CART_STORAGE_KEY = "mk_cart_items";
export const SAVED_FOR_LATER_KEY = "mk_saved_for_later";

export function saveItemForLaterList(
  cart: CartItem[],
  saved: CartItem[],
  id: string
): { cart: CartItem[]; saved: CartItem[] } {
  const target = cart.find((item) => item.id === id);
  if (!target) return { cart, saved };
  const nextCart = cart.filter((item) => item.id !== id);
  const existingSaved = saved.find((item) => item.id === id);
  const nextSaved = existingSaved
    ? saved.map((item) =>
        item.id === id
          ? {
              ...item,
              quantity: Math.min(Math.max(1, target.quantity), Math.max(1, target.maxStock)),
              maxStock: target.maxStock,
              price: target.price,
            }
          : item
      )
    : [{ ...target, quantity: Math.max(1, target.quantity) }, ...saved];
  return { cart: nextCart, saved: nextSaved };
}

export function moveSavedItemToCartList(
  cart: CartItem[],
  saved: CartItem[],
  id: string
): { cart: CartItem[]; saved: CartItem[] } {
  const target = saved.find((item) => item.id === id);
  if (!target) return { cart, saved };
  const nextSaved = saved.filter((item) => item.id !== id);
  const existingCart = cart.find((item) => item.id === id);
  const nextCart = existingCart
    ? cart.map((item) =>
        item.id === id
          ? { ...item, quantity: Math.min(item.quantity + target.quantity, item.maxStock) }
          : item
      )
    : [...cart, target];
  return { cart: nextCart, saved: nextSaved };
}

export function removeSavedItemList(saved: CartItem[], id: string): CartItem[] {
  return saved.filter((item) => item.id !== id);
}

export interface ReorderOrderItemInput {
  book_id?: string | null;
  title?: string | null;
  quantity?: number | null;
}

export interface ReorderCatalogBookInput {
  id: string;
  slug: string;
  title?: string | null;
  title_ta?: string | null;
  titleTa?: string | null;
  title_en?: string | null;
  titleEn?: string | null;
  author?: string | null;
  author_ta?: string | null;
  authorTa?: string | null;
  author_en?: string | null;
  authorEn?: string | null;
  price: number;
  discount_price?: number | null;
  discountPrice?: number | null;
  stock?: number | null;
  image?: string | null;
  cover_front?: string | null;
  cover_url?: string | null;
}

export interface ReorderPlanResult {
  toAdd: CartItem[];
  skipped: Array<{ title: string; reason: "out_of_stock" | "unavailable" }>;
}

/**
 * Matches past order items against live catalog inventory for one-tap reorder.
 */
export function buildReorderPlan(
  orderItems: readonly ReorderOrderItemInput[],
  catalogBooks: readonly ReorderCatalogBookInput[]
): ReorderPlanResult {
  const byId = new Map<string, ReorderCatalogBookInput>();
  const byNormalizedTitle = new Map<string, ReorderCatalogBookInput>();

  for (const book of catalogBooks) {
    if (!book?.id) continue;
    byId.set(String(book.id), book);
    for (const candidate of [book.title, book.title_ta, book.titleTa, book.title_en, book.titleEn]) {
      const normalized = (candidate || "").trim().toLowerCase();
      if (normalized && !byNormalizedTitle.has(normalized)) {
        byNormalizedTitle.set(normalized, book);
      }
    }
  }

  const toAdd: CartItem[] = [];
  const skipped: Array<{ title: string; reason: "out_of_stock" | "unavailable" }> = [];

  for (const item of orderItems) {
    const label = (item.title || "").trim() || "Untitled";
    const match =
      (item.book_id ? byId.get(String(item.book_id)) : undefined) ||
      byNormalizedTitle.get(label.toLowerCase());

    if (!match) {
      skipped.push({ title: label, reason: "unavailable" });
      continue;
    }

    const stock = Number(match.stock ?? 0);
    if (!Number.isFinite(stock) || stock <= 0) {
      skipped.push({
        title: match.title_ta || match.titleTa || match.title || label,
        reason: "out_of_stock",
      });
      continue;
    }

    const effectivePrice = Number(match.discount_price ?? match.discountPrice ?? match.price ?? 0);
    const requestedQty = Math.max(1, Number(item.quantity ?? 1));
    toAdd.push({
      id: String(match.id),
      title: match.title_ta || match.titleTa || match.title || label,
      titleEn: match.title_en || match.titleEn || match.title || label,
      author: match.author_ta || match.authorTa || match.author || "",
      authorEn: match.author_en || match.authorEn || match.author || "",
      price: effectivePrice,
      image: match.image || match.cover_front || match.cover_url || "/images/books/book-placeholder.webp",
      slug: match.slug,
      quantity: Math.min(requestedQty, stock),
      maxStock: stock,
    });
  }

  return { toAdd, skipped };
}
