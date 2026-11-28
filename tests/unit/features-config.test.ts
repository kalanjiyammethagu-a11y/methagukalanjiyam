import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FEATURE_FLAGS,
  STORE_TUNABLES,
  escapeCsvCell,
  estimateDeliveryByPincode,
  isValidIndianPhone,
  isValidIndianPincode,
  normalizeIndianPhoneDigits,
} from "../../src/lib/features.ts";

describe("Feature Flags & E-Commerce Quick-Win Helpers", () => {
  it("exposes explicit toggle flags and positive tunable thresholds", () => {
    assert.equal(typeof FEATURE_FLAGS.searchNoResultsFallback, "boolean");
    assert.equal(typeof FEATURE_FLAGS.unguessableOrderTrackingLink, "boolean");
    assert.ok(STORE_TUNABLES.lowStockThreshold >= 1);
    assert.ok(STORE_TUNABLES.defaultFreeShippingThreshold > 0);
  });

  it("estimates delivery ETA and fees cleanly by Indian 6-digit pincode", () => {
    assert.equal(isValidIndianPincode("600017"), true);
    assert.equal(isValidIndianPincode("000017"), false);
    assert.equal(isValidIndianPincode("12345"), false);

    const chennai = estimateDeliveryByPincode("600017");
    assert.equal(chennai?.zone, "tamil-nadu");
    assert.equal(chennai?.shippingRegion, "tamil-nadu");
    assert.equal(chennai?.fee, 60);

    const bengaluru = estimateDeliveryByPincode("560001");
    assert.equal(bengaluru?.zone, "south-india");
    assert.equal(bengaluru?.shippingRegion, "other-india");
    assert.equal(bengaluru?.fee, 100);

    const delhi = estimateDeliveryByPincode("110001");
    assert.equal(delhi?.zone, "rest-of-india");
    assert.equal(delhi?.fee, 100);

    assert.equal(estimateDeliveryByPincode("012345"), null);
  });

  it("normalizes Indian mobile phone numbers safely", () => {
    assert.equal(normalizeIndianPhoneDigits("+91 98765 43210"), "9876543210");
    assert.equal(normalizeIndianPhoneDigits("09876543210"), "9876543210");
    assert.equal(isValidIndianPhone("+91 63846 54946"), true);
    assert.equal(isValidIndianPhone("1234567890"), false);
  });

  it("escapes CSV quotes and neutralizes spreadsheet formula injection prefixes", () => {
    assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), `"'=CMD|' /C calc'!A0"`);
    assert.equal(escapeCsvCell("+1+1"), `"'+1+1"`);
    assert.equal(escapeCsvCell("-100"), `"'-100"`);
    assert.equal(escapeCsvCell("@SUM(A1)"), `"'@SUM(A1)"`);
    assert.equal(escapeCsvCell('Hello "World"'), `"Hello ""World"""`);
  });
});
