import assert from "node:assert/strict";
import test from "node:test";
import {
  buildReorderPlan,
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

test("buildReorderPlan adds in-stock items capped at live stock and reports out-of-stock skips", () => {
  const plan = buildReorderPlan(
    [
      { book_id: "b1", title: "Nenjuram", quantity: 4 },
      { book_id: "b2", title: "Sold Out Volume", quantity: 1 },
      { title: "Missing Book", quantity: 2 },
    ],
    [
      {
        id: "b1",
        slug: "nenjuram",
        title: "நெஞ்சுரம்",
        title_en: "Nenjuram",
        price: 300,
        discount_price: 250,
        stock: 2,
      },
      {
        id: "b2",
        slug: "sold-out",
        title: "Sold Out Volume",
        price: 400,
        stock: 0,
      },
    ]
  );

  assert.equal(plan.toAdd.length, 1);
  assert.equal(plan.toAdd[0].id, "b1");
  assert.equal(plan.toAdd[0].price, 250);
  assert.equal(plan.toAdd[0].quantity, 2);
  assert.deepEqual(plan.skipped, [
    { title: "Sold Out Volume", reason: "out_of_stock" },
    { title: "Missing Book", reason: "unavailable" },
  ]);
});
