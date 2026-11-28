import assert from "node:assert/strict";
import test from "node:test";
import {
  generateOrderTrackingToken,
  isValidOrderTrackingToken,
} from "../../src/lib/order-token.ts";
import {
  _setEmailTransportForTests,
  sendOrderConfirmationEmail,
  type EmailSendPayload,
} from "../../src/lib/email.ts";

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

test("sendOrderConfirmationEmail renders bilingual HTML with escaped content and tracking token link", async () => {
  const sentPayloads: EmailSendPayload[] = [];
  _setEmailTransportForTests({
    async send(payload) {
      sentPayloads.push(payload);
      return { data: { id: "test-email-1" }, error: null };
    },
  });

  try {
    const result = await sendOrderConfirmationEmail({
      to: "reader@example.com",
      customerName: 'Arivu <script>alert("xss")</script>',
      orderNumber: "MK-908172",
      totalAmount: 540,
      items: [{ title: "நெஞ்சுரம்", quantity: 2, price: 240, line_total: 480 }],
      trackingUrl: "https://methagukalanjiyam.in/orders/MK-908172?token=abcdef1234567890",
    });

    assert.equal(result.success, true);
    assert.equal(result.id, "test-email-1");
    assert.equal(sentPayloads.length, 1);

    const payload = sentPayloads[0];
    assert.equal(payload.to, "reader@example.com");
    assert.match(payload.subject, /MK-908172/);
    assert.match(payload.subject, /மேதகு களஞ்சியம்/);
    assert.ok(!payload.html.includes("<script>"));
    assert.match(payload.html, /&lt;script&gt;/);
    assert.match(payload.html, /token=abcdef1234567890/);
    assert.match(payload.text, /MK-908172/);
    assert.match(payload.text, /நெஞ்சுரம்/);
  } finally {
    _setEmailTransportForTests(null);
  }
});
