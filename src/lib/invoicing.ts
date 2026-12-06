import path from "node:path";
import fs from "node:fs";
import PDFDocument from "pdfkit";
import { allBooks } from "@/data/books";

export type InvoiceTaxMode = "bill_of_supply" | "tax_invoice";

export interface SellerInvoiceConfig {
  legalName: string;
  address: string;
  state: string;
  gstin: string | null;
  pan: string | null;
  udyamNumber?: string | null;
  supportEmail: string;
  prefix: string;
  creditNotePrefix: string;
  taxMode: InvoiceTaxMode; // CONFIRM WITH CA: printed books are generally GST-exempt (HSN 4901 -> Bill of Supply)
  defaultBookTaxRatePercent: number; // CONFIRM WITH CA
  defaultBookHsn: string; // HSN 4901 for printed books — CONFIRM WITH CA
}

export interface InvoiceLineItemSnapshot {
  title: string;
  author: string;
  sku: string;
  hsn: string;
  quantity: number;
  unitPricePaise: number;
  discountPaise: number;
  taxablePaise: number;
  taxRatePercent: number;
  taxAmountPaise: number;
  lineTotalPaise: number;
}

export interface InvoiceSnapshot {
  version: 1;
  documentType: "BILL OF SUPPLY" | "TAX INVOICE" | "CREDIT NOTE";
  invoiceNumber: string;
  creditNoteNumber?: string | null;
  originalInvoiceNumber?: string | null;
  financialYear: string;
  orderNumber: string;
  orderDateIso: string;
  invoiceDateIso: string;
  paymentMethod: string;
  maskedPaymentId: string;
  seller: {
    legalName: string;
    address: string;
    state: string;
    gstin: string | null;
    pan: string | null;
    udyamNumber?: string | null;
    supportEmail: string;
  };
  buyer: {
    name: string;
    phone: string;
    email: string;
    billingAddress: string;
    shippingAddress: string;
    state: string;
  };
  placeOfSupply: string;
  isIntraState: boolean;
  items: InvoiceLineItemSnapshot[];
  totals: {
    subtotalPaise: number;
    shippingPaise: number;
    discountPaise: number;
    taxablePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    totalTaxPaise: number;
    roundingAdjustmentPaise: number;
    grandTotalPaise: number;
    amountInWords: string;
  };
  caNote: string;
}

export function getSellerInvoiceConfig(): SellerInvoiceConfig {
  const taxModeRaw = process.env.INVOICE_TAX_MODE;
  const taxMode: InvoiceTaxMode =
    taxModeRaw === "tax_invoice" ? "tax_invoice" : "bill_of_supply";
  const prefix = (process.env.INVOICE_PREFIX || "MK").trim().toUpperCase();
  const rate =
    taxMode === "tax_invoice"
      ? Math.max(0, Number(process.env.INVOICE_BOOK_TAX_RATE || 0) || 0)
      : 0;

  return {
    legalName: process.env.SELLER_LEGAL_NAME || "Methagu Kalanjiyam (Deepak Haarvin S)",
    address:
      process.env.SELLER_ADDRESS ||
      "211/1, South Street, Kanarpatti, Manur, Tirunelveli, Tamil Nadu - 627201",
    state: process.env.SELLER_STATE || "Tamil Nadu",
    gstin: process.env.SELLER_GSTIN?.trim() || null,
    pan: process.env.SELLER_PAN?.trim() || null,
    udyamNumber: process.env.SELLER_UDYAM_NUMBER?.trim() || "UDYAM-TN-18-0101323",
    supportEmail:
      process.env.RESEND_FROM_EMAIL?.match(/<([^>]+)>/)?.[1] ||
      "support@methagukalanjiyam.in",
    prefix,
    creditNotePrefix: `${prefix}-CN`,
    taxMode,
    defaultBookTaxRatePercent: rate,
    defaultBookHsn: process.env.INVOICE_BOOK_HSN || "4901",
  };
}

export function computeIndianFinancialYear(dateInput: Date | string = new Date()): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const year = Number.isNaN(d.getTime()) ? new Date().getUTCFullYear() : d.getUTCFullYear();
  const month = Number.isNaN(d.getTime()) ? new Date().getUTCMonth() + 1 : d.getUTCMonth() + 1;
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}

export function formatSequentialDocumentNumber(prefix: string, fy: string, seq: number): string {
  return `${prefix}/${fy}/${String(Math.max(1, Math.trunc(seq))).padStart(5, "0")}`;
}

export function maskRazorpayPaymentId(paymentId?: string | null): string {
  const clean = (paymentId || "").trim();
  if (!clean) return "ONLINE";
  if (clean.length <= 10) return clean;
  return `${clean.slice(0, 6)}****${clean.slice(-4)}`;
}

function normalizeState(raw?: string | null): string {
  const s = (raw || "").trim().toLowerCase();
  if (s === "tn" || s.includes("tamil nadu") || s.includes("தமிழ்நாடு")) {
    return "tamil nadu";
  }
  return s;
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seven", "Eighty", "Ninety"];
TENS[7] = "Seventy";

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n] || "";
  const t = Math.floor(n / 10);
  const o = n % 10;
  return `${TENS[t]}${o > 0 ? " " + ONES[o] : ""}`.trim();
}

function integerToIndianWords(num: number): string {
  if (num === 0) return "Zero";
  const crore = Math.floor(num / 10_000_000);
  const lakh = Math.floor((num % 10_000_000) / 100_000);
  const thousand = Math.floor((num % 100_000) / 1_000);
  const hundred = Math.floor((num % 1_000) / 100);
  const rest = num % 100;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${integerToIndianWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rest > 0) parts.push(twoDigitsToWords(rest));
  return parts.join(" ").trim();
}

export function amountToWordsINR(paise: number): string {
  const cleanPaise = Math.max(0, Math.round(paise));
  const rupees = Math.floor(cleanPaise / 100);
  const remPaise = cleanPaise % 100;
  if (remPaise === 0) {
    return `Rupees ${integerToIndianWords(rupees)} Only`;
  }
  return `Rupees ${integerToIndianWords(rupees)} and Paise ${twoDigitsToWords(remPaise)} Only`;
}

export function calculateInvoiceTaxes(params: {
  items: Array<{
    book_id?: string | null;
    title: string;
    quantity: number;
    price: number;
    line_total?: number;
  }>;
  shippingRupees: number;
  discountRupees: number;
  buyerState: string;
  sellerConfig?: SellerInvoiceConfig;
  chargedPaise?: number;
}): {
  items: InvoiceLineItemSnapshot[];
  isIntraState: boolean;
  totals: InvoiceSnapshot["totals"];
} {
  const cfg = params.sellerConfig || getSellerInvoiceConfig();
  const isIntraState = normalizeState(params.buyerState) === normalizeState(cfg.state);
  const rate = cfg.taxMode === "tax_invoice" ? cfg.defaultBookTaxRatePercent : 0;

  let subtotalPaise = 0;
  let totalTaxablePaise = 0;
  let totalTaxPaise = 0;

  const itemSnapshots: InvoiceLineItemSnapshot[] = params.items.map((it) => {
    const qty = Math.max(1, Math.trunc(Number(it.quantity || 1)));
    const unitPricePaise = Math.round(Number(it.price || 0) * 100);
    const lineTotalPaise = Math.round(
      Number(it.line_total ?? Number(it.price || 0) * qty) * 100
    );
    subtotalPaise += lineTotalPaise;

    const taxablePaise =
      rate > 0 ? Math.round((lineTotalPaise * 100) / (100 + rate)) : lineTotalPaise;
    const taxAmountPaise = lineTotalPaise - taxablePaise;
    totalTaxablePaise += taxablePaise;
    totalTaxPaise += taxAmountPaise;

    const catalogBook = it.book_id
      ? allBooks.find((b) => b.id === it.book_id || b.slug === it.book_id)
      : undefined;

    return {
      title: it.title,
      author: catalogBook?.authorEn || catalogBook?.author || "Methagu Publication",
      sku: catalogBook?.slug || it.book_id || "BOOK",
      hsn: cfg.defaultBookHsn,
      quantity: qty,
      unitPricePaise,
      discountPaise: 0,
      taxablePaise,
      taxRatePercent: rate,
      taxAmountPaise,
      lineTotalPaise,
    };
  });

  const shippingPaise = Math.round(Number(params.shippingRupees || 0) * 100);
  const discountPaise = Math.round(Number(params.discountRupees || 0) * 100);
  const grandTotalPaise = subtotalPaise + shippingPaise - discountPaise;

  if (
    params.chargedPaise !== undefined &&
    Math.abs(grandTotalPaise - params.chargedPaise) > 0
  ) {
    throw new Error(
      `Invoice total mismatch: computed ${grandTotalPaise} paise vs charged ${params.chargedPaise} paise`
    );
  }

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  if (totalTaxPaise > 0) {
    if (isIntraState) {
      cgstPaise = Math.floor(totalTaxPaise / 2);
      sgstPaise = totalTaxPaise - cgstPaise;
    } else {
      igstPaise = totalTaxPaise;
    }
  }

  return {
    items: itemSnapshots,
    isIntraState,
    totals: {
      subtotalPaise,
      shippingPaise,
      discountPaise,
      taxablePaise: totalTaxablePaise + shippingPaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalTaxPaise,
      roundingAdjustmentPaise: 0,
      grandTotalPaise,
      amountInWords: amountToWordsINR(grandTotalPaise),
    },
  };
}

export function buildInvoiceSnapshot(params: {
  orderNumber: string;
  orderCreatedAt: string;
  invoiceNumber: string;
  creditNoteNumber?: string | null;
  invoiceDateIso?: string;
  paymentMethod?: string | null;
  razorpayPaymentId?: string | null;
  buyerEmail?: string | null;
  shippingAddress: {
    full_name?: string;
    phone?: string;
    house_name?: string;
    street?: string;
    landmark?: string;
    city?: string;
    state?: string;
    pincode?: string;
  };
  items: Array<{
    book_id?: string | null;
    title: string;
    quantity: number;
    price: number;
    line_total?: number;
  }>;
  subtotal: number;
  shippingFee: number;
  discount: number;
  totalAmount: number;
  sellerConfig?: SellerInvoiceConfig;
}): InvoiceSnapshot {
  const cfg = params.sellerConfig || getSellerInvoiceConfig();
  const invoiceDateIso = params.invoiceDateIso || new Date().toISOString();
  const fy = computeIndianFinancialYear(invoiceDateIso);
  const addr = params.shippingAddress || {};
  const addressText = [
    addr.house_name,
    addr.street,
    addr.landmark,
    addr.city,
    addr.state,
    addr.pincode,
  ]
    .filter(Boolean)
    .join(", ");

  const chargedPaise = Math.round(Number(params.totalAmount || 0) * 100);
  const { items, isIntraState, totals } = calculateInvoiceTaxes({
    items: params.items,
    shippingRupees: params.shippingFee,
    discountRupees: params.discount,
    buyerState: addr.state || "",
    sellerConfig: cfg,
    chargedPaise,
  });

  const isCreditNote = Boolean(params.creditNoteNumber);

  return {
    version: 1,
    documentType: isCreditNote
      ? "CREDIT NOTE"
      : cfg.taxMode === "tax_invoice"
      ? "TAX INVOICE"
      : "BILL OF SUPPLY",
    invoiceNumber: params.invoiceNumber,
    creditNoteNumber: params.creditNoteNumber || null,
    originalInvoiceNumber: isCreditNote ? params.invoiceNumber : null,
    financialYear: fy,
    orderNumber: params.orderNumber,
    orderDateIso: params.orderCreatedAt,
    invoiceDateIso,
    paymentMethod: (params.paymentMethod || "Online (Razorpay)").toUpperCase(),
    maskedPaymentId: maskRazorpayPaymentId(params.razorpayPaymentId),
    seller: {
      legalName: cfg.legalName,
      address: cfg.address,
      state: cfg.state,
      gstin: cfg.gstin,
      pan: cfg.pan,
      udyamNumber: cfg.udyamNumber || null,
      supportEmail: cfg.supportEmail,
    },
    buyer: {
      name: addr.full_name || "Customer",
      phone: addr.phone || "",
      email: params.buyerEmail || "",
      billingAddress: addressText,
      shippingAddress: addressText,
      state: addr.state || "",
    },
    placeOfSupply: addr.state || cfg.state,
    isIntraState,
    items,
    totals,
    caNote:
      cfg.taxMode === "bill_of_supply"
        ? "Printed books (HSN 4901) issued as Bill of Supply — CONFIRM WITH CA."
        : "Tax Invoice generated per configured GST rate — CONFIRM WITH CA.",
  };
}

function formatPaise(paise: number): string {
  return `Rs. ${(paise / 100).toFixed(2)}`;
}

function hasTamilChars(text: string): boolean {
  return /[\u0B80-\u0BFF]/.test(text);
}

export async function generateInvoicePdfBuffer(snapshot: InvoiceSnapshot): Promise<Buffer> {
  const fontsDir = path.join(process.cwd(), "src", "assets", "fonts");
  const tamilFontPath = path.join(fontsDir, "NotoSansTamil-Regular.ttf");
  const sansFontPath = path.join(fontsDir, "NotoSans-Regular.ttf");
  const hasTamilFont = fs.existsSync(tamilFontPath);
  const hasSansFont = fs.existsSync(sansFontPath);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", (err: Error) => reject(err));

    if (hasSansFont) {
      doc.registerFont("Sans", sansFontPath);
    }
    if (hasTamilFont) {
      doc.registerFont("Tamil", tamilFontPath);
    }

    const selectFontFor = (text: string) => {
      if (hasTamilChars(text) && hasTamilFont) {
        doc.font("Tamil");
      } else if (hasSansFont) {
        doc.font("Sans");
      } else {
        doc.font("Helvetica");
      }
    };

    const drawText = (
      text: string,
      x?: number,
      y?: number,
      options?: PDFKit.Mixins.TextOptions
    ) => {
      selectFontFor(text);
      if (x !== undefined && y !== undefined) {
        doc.text(text, x, y, options);
      } else {
        doc.text(text, options);
      }
    };

    // Header
    doc.fontSize(18).fillColor("#0A6847");
    drawText(`${snapshot.seller.legalName} — ${snapshot.documentType}`);
    doc.fontSize(10).fillColor("#444444");
    drawText("மேதகு களஞ்சியம் — Rare Tamil Literature & National Archives");
    doc.moveDown(0.5);

    // Document metadata
    doc.fontSize(9).fillColor("#111111");
    drawText(
      `Invoice No: ${snapshot.invoiceNumber}   |   FY: ${snapshot.financialYear}   |   Order No: ${snapshot.orderNumber}`
    );
    if (snapshot.creditNoteNumber) {
      drawText(
        `Credit Note No: ${snapshot.creditNoteNumber}   |   Original Invoice: ${snapshot.originalInvoiceNumber || snapshot.invoiceNumber}`
      );
    }
    drawText(
      `Order Date: ${snapshot.orderDateIso.slice(0, 10)}   |   Invoice Date: ${snapshot.invoiceDateIso.slice(0, 10)}`
    );
    drawText(
      `Payment: ${snapshot.paymentMethod} (${snapshot.maskedPaymentId})   |   Place of Supply: ${snapshot.placeOfSupply} (${snapshot.isIntraState ? "Intra-State" : "Inter-State"})`
    );

    doc.moveDown(0.8);
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor("#CCCCCC").stroke();
    doc.moveDown(0.6);

    // Seller & Buyer columns
    const topY = doc.y;
    doc.fontSize(9).fillColor("#0A6847");
    drawText("SOLD BY / விற்பனையாளர்:", 40, topY, { width: 240 });
    doc.fillColor("#111111");
    drawText(snapshot.seller.legalName, 40, topY + 14, { width: 240 });
    drawText(snapshot.seller.address, 40, doc.y, { width: 240 });
    if (snapshot.seller.gstin) drawText(`GSTIN: ${snapshot.seller.gstin}`, 40, doc.y, { width: 240 });
    if (snapshot.seller.pan) drawText(`PAN: ${snapshot.seller.pan}`, 40, doc.y, { width: 240 });
    if (snapshot.seller.udyamNumber) {
      drawText(`Udyam Reg: ${snapshot.seller.udyamNumber}`, 40, doc.y, { width: 240 });
    }
    drawText(`Support: ${snapshot.seller.supportEmail}`, 40, doc.y, { width: 240 });
    const leftEndY = doc.y;

    doc.fillColor("#0A6847");
    drawText("BILL TO / SHIP TO — வாங்குபவர்:", 300, topY, { width: 255 });
    doc.fillColor("#111111");
    drawText(snapshot.buyer.name, 300, topY + 14, { width: 255 });
    drawText(snapshot.buyer.shippingAddress, 300, doc.y, { width: 255 });
    if (snapshot.buyer.phone) drawText(`Phone: ${snapshot.buyer.phone}`, 300, doc.y, { width: 255 });
    if (snapshot.buyer.email) drawText(`Email: ${snapshot.buyer.email}`, 300, doc.y, { width: 255 });
    const rightEndY = doc.y;

    doc.y = Math.max(leftEndY, rightEndY) + 14;
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor("#CCCCCC").stroke();
    doc.moveDown(0.6);

    // Table Header
    const headerY = doc.y;
    doc.fontSize(8.5).fillColor("#0A6847");
    drawText("#", 40, headerY, { width: 20 });
    drawText("Item / நூல் (Author / HSN)", 60, headerY, { width: 215 });
    drawText("Qty", 280, headerY, { width: 35, align: "right" });
    drawText("Unit", 320, headerY, { width: 65, align: "right" });
    drawText("Tax", 390, headerY, { width: 70, align: "right" });
    drawText("Total", 465, headerY, { width: 90, align: "right" });
    doc.y = headerY + 16;
    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor("#E5E7EB").stroke();
    doc.moveDown(0.4);

    // Rows
    doc.fillColor("#111111");
    snapshot.items.forEach((item, idx) => {
      const y = doc.y;
      drawText(String(idx + 1), 40, y, { width: 20 });
      drawText(`${item.title}\n${item.author} · HSN ${item.hsn}`, 60, y, { width: 215 });
      const rowEndY = doc.y;
      drawText(String(item.quantity), 280, y, { width: 35, align: "right" });
      drawText(formatPaise(item.unitPricePaise), 320, y, { width: 65, align: "right" });
      drawText(
        `${item.taxRatePercent}% (${formatPaise(item.taxAmountPaise)})`,
        390,
        y,
        { width: 70, align: "right" }
      );
      drawText(formatPaise(item.lineTotalPaise), 465, y, { width: 90, align: "right" });
      doc.y = Math.max(rowEndY, y + 18) + 6;
    });

    doc.moveTo(40, doc.y).lineTo(555, doc.y).strokeColor("#CCCCCC").stroke();
    doc.moveDown(0.6);

    // Totals
    const tot = snapshot.totals;
    const summaryRows: Array<[string, string]> = [
      ["Subtotal", formatPaise(tot.subtotalPaise)],
      ["Shipping & Handling", formatPaise(tot.shippingPaise)],
    ];
    if (tot.discountPaise > 0) summaryRows.push(["Discount", `-${formatPaise(tot.discountPaise)}`]);
    if (tot.cgstPaise > 0 || tot.sgstPaise > 0) {
      summaryRows.push(["CGST", formatPaise(tot.cgstPaise)]);
      summaryRows.push(["SGST", formatPaise(tot.sgstPaise)]);
    }
    if (tot.igstPaise > 0) summaryRows.push(["IGST", formatPaise(tot.igstPaise)]);
    summaryRows.push(["Grand Total (Paid)", formatPaise(tot.grandTotalPaise)]);

    for (const [label, val] of summaryRows) {
      const ry = doc.y;
      doc.fontSize(label.startsWith("Grand") ? 10.5 : 9).fillColor("#111111");
      drawText(label, 330, ry, { width: 130, align: "right" });
      drawText(val, 465, ry, { width: 90, align: "right" });
      doc.y = ry + 16;
    }

    doc.moveDown(0.5);
    doc.fontSize(9).fillColor("#222222");
    drawText(`Amount in words: ${tot.amountInWords}`, 40, doc.y, { width: 515 });
    doc.moveDown(1);

    // Footer
    doc.fontSize(8).fillColor("#555555");
    drawText(
      "Return & Refund Policy: Orders can be cancelled before dispatch; verified refunds settle to the original payment method within 5–7 working days.",
      40,
      doc.y,
      { width: 515 }
    );
    drawText(snapshot.caNote, 40, doc.y + 4, { width: 515 });
    drawText(
      "This is a computer-generated invoice / கணினி மூலம் உருவாக்கப்பட்ட ரசீது. Authorized Signatory — Methagu Kalanjiyam.",
      40,
      doc.y + 4,
      { width: 515 }
    );

    doc.end();
  });
}
