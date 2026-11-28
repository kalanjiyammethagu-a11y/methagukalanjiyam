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
