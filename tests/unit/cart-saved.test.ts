import assert from "node:assert/strict";
import test from "node:test";
import {
  moveSavedItemToCartList,
  removeSavedItemList,
  saveItemForLaterList,
  type CartItem,
} from "../../src/lib/cart-utils.ts";

const bookA: CartItem = {
  id: "book-a",
  title: "நெஞ்சுரம்",
  titleEn: "Nenjuram",
  author: "ஆசிரியர்",
  authorEn: "Author",
  price: 250,
  image: "/images/books/book-placeholder.webp",
  slug: "nenjuram",
  quantity: 2,
  maxStock: 5,
};

const bookB: CartItem = {
  ...bookA,
  id: "book-b",
  slug: "katunayake",
  title: "கட்டுநாயக்கா",
  titleEn: "Katunayake",
  quantity: 1,
  maxStock: 3,
};

test("saveItemForLaterList and moveSavedItemToCartList preserve items cleanly and respect maxStock", () => {
  const step1 = saveItemForLaterList([bookA, bookB], [], "book-a");
  assert.deepEqual(
    step1.cart.map((i) => i.id),
    ["book-b"]
  );
  assert.deepEqual(
    step1.saved.map((i) => i.id),
    ["book-a"]
  );

  // Move saved item back while already having 4 units in cart (capped at maxStock=5)
  const existingCart = [{ ...bookA, quantity: 4 }, bookB];
  const step2 = moveSavedItemToCartList(existingCart, step1.saved, "book-a");
  assert.equal(step2.saved.length, 0);
  const movedA = step2.cart.find((i) => i.id === "book-a");
  assert.equal(movedA?.quantity, 5);

  const step3 = removeSavedItemList([bookA, bookB], "book-a");
  assert.deepEqual(
    step3.map((i) => i.id),
    ["book-b"]
  );
});
