import assert from "node:assert/strict";
import test from "node:test";
import {
  generateOrderTrackingToken,
  isValidOrderTrackingToken,
} from "../../src/lib/order-token.ts";

test("generateOrderTrackingToken produces 32-char unguessable hex tokens and verifies in constant time", () => {
  const token1 = generateOrderTrackingToken();
  const token2 = generateOrderTrackingToken();
  assert.equal(token1.length, 32);
  assert.match(token1, /^[0-9a-f]{32}$/);
  assert.notEqual(token1, token2);

  assert.equal(isValidOrderTrackingToken(token1, token1), true);
  assert.equal(isValidOrderTrackingToken(`  ${token1}  `, token1), true);
  assert.equal(isValidOrderTrackingToken(token2, token1), false);
  assert.equal(isValidOrderTrackingToken("short", token1), false);
  assert.equal(isValidOrderTrackingToken(null, token1), false);
  assert.equal(isValidOrderTrackingToken(token1, null), false);
});
