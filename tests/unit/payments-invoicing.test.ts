import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { verifyPaymentSignature, verifyWebhookSignature } from "../../src/lib/crypto";
import { createRazorpayRefund } from "../../src/lib/razorpay";
import {
  canTransitionOrderStatus,
  canTransitionPaymentStatus,
  canCustomerCancelOrder,
  canRetryOrderPayment,
} from "../../src/lib/order-state-machine";
import {
  computeIndianFinancialYear,
  formatSequentialDocumentNumber,
  calculateInvoiceTaxes,
  buildInvoiceSnapshot,
  generateInvoicePdfBuffer,
  amountToWordsINR,
  type SellerInvoiceConfig,
} from "../../src/lib/invoicing";

test("Razorpay payment and webhook signatures reject tampering and missing secrets", () => {
  const secret = "test_secret_1234567890";
  const orderId = "order_Test1234567890";
  const paymentId = "pay_Test1234567890";
  const validSig = crypto.createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");

  assert.equal(verifyPaymentSignature({ order_id: orderId, payment_id: paymentId, signature: validSig, secret }), true);
  assert.equal(verifyPaymentSignature({ order_id: orderId, payment_id: "pay_Tampered123456", signature: validSig, secret }), false);
  assert.equal(verifyPaymentSignature({ order_id: orderId, payment_id: paymentId, signature: validSig, secret: "" }), false);

  const rawBody = JSON.stringify({ event: "payment.captured", created_at: 1700000000 });
  const whSig = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  assert.equal(verifyWebhookSignature(rawBody, whSig, secret), true);
  assert.equal(verifyWebhookSignature(rawBody + " ", whSig, secret), false);
});

test("order and payment state machine enforces allowed transitions and blocks regressions", () => {
  assert.equal(canTransitionOrderStatus("pending", "confirmed"), true);
  assert.equal(canTransitionOrderStatus("confirmed", "dispatched"), true);
  assert.equal(canTransitionOrderStatus("delivered", "pending"), false);
  assert.equal(canTransitionOrderStatus("cancelled", "confirmed"), false);

  assert.equal(canTransitionPaymentStatus("pending", "authorized"), true);
  assert.equal(canTransitionPaymentStatus("authorized", "paid"), true);
  assert.equal(canTransitionPaymentStatus("paid", "pending"), false);
  assert.equal(canTransitionPaymentStatus("paid", "failed"), false);
  assert.equal(canTransitionPaymentStatus("paid", "refunded"), true);

  assert.equal(canCustomerCancelOrder("confirmed", "Packed"), true);
  assert.equal(canCustomerCancelOrder("dispatched", "Shipped"), false);
  assert.equal(canRetryOrderPayment("pending", "failed"), true);
  assert.equal(canRetryOrderPayment("confirmed", "paid"), false);
});

test("refund helper validates paise, idempotency key, and produces deterministic mock refund", async () => {
  const prevMock = process.env.ALLOW_MOCK_CHECKOUT;
  process.env.ALLOW_MOCK_CHECKOUT = "true";
  try {
    await assert.rejects(
      () =>
        createRazorpayRefund({
          paymentId: "pay_Test123456",
          amountPaise: 0,
          idempotencyKey: "cancel_order_12345",
        }),
      /positive integer/
    );
    await assert.rejects(
      () =>
        createRazorpayRefund({
          paymentId: "pay_Test123456",
          amountPaise: 1000,
          idempotencyKey: "short",
        }),
      /idempotency/i
    );

    const r1 = await createRazorpayRefund({
      paymentId: "pay_Test123456",
      amountPaise: 50000,
      idempotencyKey: "cancel_order_12345",
      reason: "Test cancel",
    });
    const r2 = await createRazorpayRefund({
      paymentId: "pay_Test123456",
      amountPaise: 50000,
      idempotencyKey: "cancel_order_12345",
      reason: "Test cancel",
    });
    assert.equal(r1.id, r2.id);
    assert.equal(r1.amount, 50000);
  } finally {
    if (prevMock === undefined) delete process.env.ALLOW_MOCK_CHECKOUT;
    else process.env.ALLOW_MOCK_CHECKOUT = prevMock;
  }
});

test("invoice numbering computes Indian FY cleanly and yields unique sequential numbers", () => {
  assert.equal(computeIndianFinancialYear("2026-03-31T10:00:00Z"), "2025-26");
  assert.equal(computeIndianFinancialYear("2026-04-01T10:00:00Z"), "2026-27");

  const issued = new Set<string>();
  for (let i = 1; i <= 25; i++) {
    issued.add(formatSequentialDocumentNumber("MK", "2026-27", i));
  }
  assert.equal(issued.size, 25);
  assert.ok(issued.has("MK/2026-27/00001"));
  assert.ok(issued.has("MK/2026-27/00025"));
});

test("invoice tax calculation handles intra-state CGST+SGST, inter-state IGST, rounding, and fails on total mismatch", () => {
  const baseCfg: SellerInvoiceConfig = {
    legalName: "Methagu Kalanjiyam",
    address: "Chennai, TN",
    state: "Tamil Nadu",
    gstin: "33AAAAA0000A1Z5",
    pan: "AAAAA0000A",
    supportEmail: "support@methagukalanjiyam.in",
    prefix: "MK",
    creditNotePrefix: "MK-CN",
    taxMode: "tax_invoice",
    defaultBookTaxRatePercent: 5,
    defaultBookHsn: "4901",
  };

  // Intra-state with odd tax paise to verify deterministic rounding split
  const intra = calculateInvoiceTaxes({
    items: [{ title: "ஈழ வரலாறு", quantity: 1, price: 101 }],
    shippingRupees: 60,
    discountRupees: 0,
    buyerState: "Tamil Nadu",
    sellerConfig: baseCfg,
    chargedPaise: 16100,
  });
  assert.equal(intra.isIntraState, true);
  assert.equal(intra.totals.cgstPaise + intra.totals.sgstPaise, intra.totals.totalTaxPaise);
  assert.equal(intra.totals.igstPaise, 0);
  assert.equal(intra.totals.grandTotalPaise, 16100);

  // Inter-state -> IGST
  const inter = calculateInvoiceTaxes({
    items: [{ title: "History Book", quantity: 2, price: 250 }],
    shippingRupees: 100,
    discountRupees: 0,
    buyerState: "Karnataka",
    sellerConfig: baseCfg,
    chargedPaise: 60000,
  });
  assert.equal(inter.isIntraState, false);
  assert.equal(inter.totals.cgstPaise, 0);
  assert.equal(inter.totals.sgstPaise, 0);
  assert.equal(inter.totals.igstPaise, inter.totals.totalTaxPaise);

  // Fail loudly on Razorpay charged-amount mismatch
  assert.throws(() =>
    calculateInvoiceTaxes({
      items: [{ title: "History Book", quantity: 1, price: 250 }],
      shippingRupees: 60,
      discountRupees: 0,
      buyerState: "Tamil Nadu",
      sellerConfig: baseCfg,
      chargedPaise: 99999,
    }),
    /Invoice total mismatch/
  );

  assert.equal(amountToWordsINR(56000), "Rupees Five Hundred Sixty Only");
});

test("server-side bilingual Tamil + English invoice PDF generates valid %PDF binary", async () => {
  const snapshot = buildInvoiceSnapshot({
    orderNumber: "MK-123456-TEST",
    orderCreatedAt: "2026-12-06T03:00:00Z",
    invoiceNumber: "MK/2026-27/00001",
    paymentMethod: "upi",
    razorpayPaymentId: "pay_Test1234567890",
    buyerEmail: "reader@example.com",
    shippingAddress: {
      full_name: "செந்தில் குமார்",
      phone: "9876543210",
      house_name: "12, காந்தி சாலை",
      city: "சென்னை",
      state: "Tamil Nadu",
      pincode: "600001",
    },
    items: [
      {
        book_id: "test-book",
        title: "தமிழீழ வரலாற்று ஆவணம்",
        quantity: 2,
        price: 250,
        line_total: 500,
      },
    ],
    subtotal: 500,
    shippingFee: 60,
    discount: 0,
    totalAmount: 560,
  });

  const pdfBuffer = await generateInvoicePdfBuffer(snapshot);
  assert.ok(Buffer.isBuffer(pdfBuffer));
  assert.ok(pdfBuffer.length > 2000, `Expected substantial PDF, got ${pdfBuffer.length} bytes`);
  assert.equal(pdfBuffer.subarray(0, 5).toString("utf8"), "%PDF-");
});

test("payment/order/invoice endpoints enforce ownership checks and out-of-order webhook guards", () => {
  const verifySrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/orders/verify/route.ts"), "utf8");
  const invoiceSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/orders/[orderNumber]/invoice/route.ts"), "utf8");
  const cancelSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/orders/[orderNumber]/cancel/route.ts"), "utf8");
  const retrySrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/orders/[orderNumber]/retry/route.ts"), "utf8");
  const webhookSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/webhooks/razorpay/route.ts"), "utf8");

  assert.ok(verifySrc.includes("existingOrder.user_id !== authUserId"));
  assert.ok(verifySrc.includes("rateLimit"));
  assert.ok(invoiceSrc.includes('user.id === order.user_id'));
  assert.ok(cancelSrc.includes("order.user_id !== user.id"));
  assert.ok(retrySrc.includes("order.user_id !== user.id"));
  assert.ok(webhookSrc.includes('case "payment.authorized"'));
  assert.ok(webhookSrc.includes('case "refund.failed"'));
  assert.ok(webhookSrc.includes('.in("payment_status", ["pending"])'));
});
