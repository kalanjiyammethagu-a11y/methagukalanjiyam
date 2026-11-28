"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Share2,
  Heart,
  CreditCard,
  ShoppingBag,
  Truck,
  ShieldCheck,
  MessageCircle,
  MapPin,
  Sparkles,
} from "lucide-react";
import {
  PostalSealIcon,
  ArchivalWaxSealIcon,
} from "@/components/ui/Icons";
import { Badge } from "@/components/ui/Badge";
import { QuantitySelector } from "@/components/ui/QuantitySelector";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { useLanguage } from "@/context/LanguageContext";
import { useCart } from "@/context/CartContext";
import { formatINR, cn } from "@/lib/utils";
import { getSupabaseStorageUrl } from "@/lib/book-images";
import type { BookItem } from "@/data/books";
import { localized } from "@/lib/i18n";
import {
  FEATURE_FLAGS,
  STORE_TUNABLES,
  TRUST_STRIP_ITEMS,
  estimateDeliveryByPincode,
  isValidIndianPincode,
} from "@/lib/features";
import { getGeneralWhatsAppUrl, getWhatsAppOrderUrl } from "@/lib/whatsapp";

export interface BookDetailClientProps {
  book: BookItem;
}

/**
 * Action buttons below book cover (Wishlist & Share)
 */
export function BookCoverActions({ book }: { book: BookItem }) {
  const { locale, wishlist, toggleWishlist } = useLanguage();
  const [copiedToast, setCopiedToast] = React.useState(false);
  const isTa = locale === "ta";
  const isSaved = wishlist.includes(book.id);

  const handleShare = () => {
    if (typeof navigator !== "undefined" && navigator.share) {
      navigator
        .share({
          title: isTa ? book.title : book.titleEn,
          url: window.location.href,
        })
        .catch(() => {});
    } else {
      navigator.clipboard?.writeText(window.location.href);
      setCopiedToast(true);
      setTimeout(() => setCopiedToast(false), 2500);
    }
  };

  const handleToggleWishlist = () => {
    toggleWishlist(book.id, book.title, book.titleEn);
  };

  return (
    <>
      {copiedToast && (
        <div className="fixed bottom-20 sm:bottom-6 right-6 z-50 bg-emerald-950 text-white px-4 py-2.5 rounded-2xl shadow-2xl flex items-center gap-2.5 border border-emerald-700 animate-in fade-in duration-200">
          <Check className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-bold font-tamil">
            {isTa ? "இணைப்பு நகலெடுக்கப்பட்டது!" : "Link copied to clipboard!"}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-2.5 mt-6">
        {/* Wishlist Heart Button */}
        <button
          type="button"
          onClick={handleToggleWishlist}
          className={cn(
            "min-h-[44px] px-4 py-2.5 rounded-xl border flex items-center justify-center gap-2 transition-all cursor-pointer text-xs sm:text-sm font-medium font-tamil active:scale-95 shadow-2xs",
            isSaved
              ? "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-800 font-bold"
              : "border-black/10 dark:border-white/10 text-zinc-600 dark:text-zinc-300 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-700 hover:bg-rose-50/50 dark:hover:bg-rose-950/30"
          )}
          aria-label={
            isSaved
              ? isTa ? `${book.title} — விருப்பப்பட்டியலிலிருந்து நீக்குக` : `Remove ${book.titleEn} from wishlist`
              : isTa ? `${book.title} — விருப்பப்பட்டியலில் சேர்க்க` : `Add ${book.titleEn} to wishlist`
          }
          title={isSaved ? (isTa ? "விருப்பத்தில் உள்ளது" : "In Wishlist") : (isTa ? "விருப்பப்பட்டியல்" : "Add to Wishlist")}
        >
          <Heart className={cn("h-4 w-4", isSaved && "fill-rose-600 text-rose-600")} />
          <span>{isSaved ? (isTa ? "விருப்பத்தில் உள்ளது" : "In Wishlist") : (isTa ? "விருப்பப்பட்டியல்" : "Wishlist")}</span>
        </button>

        {/* Share Button */}
        <button
          type="button"
          onClick={handleShare}
          className="min-h-[44px] px-4 py-2.5 rounded-xl border border-black/10 dark:border-white/10 flex items-center justify-center gap-2 text-zinc-600 dark:text-zinc-300 hover:text-[#0A6847] dark:hover:text-emerald-400 hover:border-[#0A6847]/30 dark:hover:border-emerald-400/30 hover:bg-[#0A6847]/5 dark:hover:bg-emerald-400/10 transition-colors cursor-pointer text-xs sm:text-sm font-medium font-tamil active:scale-95"
          aria-label={isTa ? "நூலைப் பகிர்க" : "Share this book"}
          title={isTa ? "நூலைப் பகிர்க" : "Share this book"}
        >
          <Share2 className="h-4 w-4" />
          <span>{isTa ? "நூலைப் பகிர்க" : "Share Book"}</span>
        </button>
      </div>
    </>
  );
}

/**
 * Main interactive unit for book detail:
 * Quantity selector, On-site checkout, Tabs switcher, and mobile sticky purchase bar
 */
export function BookDetailClient({ book }: BookDetailClientProps) {
  const router = useRouter();
  const { locale, shippingRegion, showToast, wishlist, toggleWishlist } = useLanguage();
  const { addToCart } = useCart();
  const [quantity, setQuantity] = React.useState(1);
  const [activeTab, setActiveTab] = React.useState<"description" | "details">("description");
  const [pincodeInput, setPincodeInput] = React.useState("");

  React.useEffect(() => {
    try {
      const saved = window.localStorage.getItem("mk_delivery_address");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed?.pincode === "string" && /^\d{6}$/.test(parsed.pincode.trim())) {
          setPincodeInput(parsed.pincode.trim());
        }
      }
    } catch {
      // Ignore storage read issues
    }
  }, []);

  const isSoldOut = book.stock <= 0;
  const isLowStock =
    FEATURE_FLAGS.productLowStockUrgency &&
    !isSoldOut &&
    book.stock <= STORE_TUNABLES.lowStockThreshold;
  const isTa = locale === "ta";
  const isSaved = wishlist.includes(book.id);
  const pincodeCheck = React.useMemo(
    () => (pincodeInput.trim().length === 6 ? estimateDeliveryByPincode(pincodeInput) : null),
    [pincodeInput]
  );

  // Robust image fallback state
  const [imgSrc, setImgSrc] = React.useState<string>(book.image || "/images/books/book-placeholder.webp");

  React.useEffect(() => {
    setImgSrc(book.image || "/images/books/book-placeholder.webp");
  }, [book.image]);

  const handleToggleWishlist = () => {
    toggleWishlist(book.id, book.title, book.titleEn);
  };

  const handleAddToCart = () => {
    addToCart({
      id: book.id,
      title: book.title,
      titleEn: book.titleEn,
      author: book.author,
      authorEn: book.authorEn,
      price: book.discountPrice ?? book.price,
      image: imgSrc,
      slug: book.slug,
      quantity,
      maxStock: book.stock || 10,
    });
    showToast({
      type: "cart",
      titleTa: "கூடையில் சேர்க்கப்பட்டது",
      titleEn: "Added to Cart",
      messageTa: `"${book.title}" உங்கள் கூடையில் சேர்க்கப்பட்டது.`,
      messageEn: `"${book.titleEn}" (${quantity} item${quantity > 1 ? "s" : ""}) added to your cart.`,
      actionLabelTa: "கூடை காண்க",
      actionLabelEn: "View Cart",
      actionHref: "/cart",
    });
  };

  const handleBuyNow = () => {
    addToCart({
      id: book.id,
      title: book.title,
      titleEn: book.titleEn,
      author: book.author,
      authorEn: book.authorEn,
      price: book.discountPrice ?? book.price,
      image: imgSrc,
      slug: book.slug,
      quantity,
      maxStock: book.stock || 10,
    });
    router.push("/cart");
  };

  return (
    <>
      {/* Price & Primary CTA Unit */}
      <GlassPanel className="p-5 sm:p-6 rounded-2xl space-y-5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <span className="text-3xl sm:text-4xl font-bold text-[#111111] dark:text-zinc-100 font-mono">
              {formatINR(book.discountPrice ?? book.price)}
            </span>
            {book.discountPrice && (
              <span className="text-lg text-[#666666] dark:text-zinc-400 line-through font-mono">
                {formatINR(book.price)}
              </span>
            )}
          </div>

          {/* Stock Status & Urgency Badge */}
          <div className="flex flex-wrap items-center gap-2">
            {isSoldOut ? (
              <Badge variant="sold_out">
                {isTa ? "கையிருப்பில் இல்லை" : "Out of Stock"}
              </Badge>
            ) : (
              <>
                <Badge variant="in_stock">
                  <Check className="h-3 w-3" />
                  <span>{isTa ? "இருப்பில் உள்ளது" : "In Stock"}</span>
                </Badge>
                {isLowStock && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-tamil">
                    <Sparkles className="h-3 w-3 shrink-0" />
                    {isTa ? `மீதம் ${book.stock} பிரதிகள் மட்டுமே!` : `Only ${book.stock} left!`}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* Out-of-Stock Quick WhatsApp Notification CTA */}
        {isSoldOut && FEATURE_FLAGS.productWhatsappShareAndAsk && (
          <div className="p-4 rounded-2xl border border-amber-300/70 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/30 space-y-2.5">
            <p className="text-xs sm:text-sm font-semibold text-amber-950 dark:text-amber-200 font-tamil">
              {isTa
                ? "இந்த நூல் தற்போது கையிருப்பில் இல்லை. மறுபதிப்பு / கையிருப்பு வந்ததும் அறிய WhatsApp மூலம் தெரிவிக்கவும்."
                : "Currently sold out. Tap below to ask or get notified on WhatsApp when back in stock."}
            </p>
            <a
              href={getGeneralWhatsAppUrl(
                `வணக்கம் மேதகு களஞ்சியம், "${book.title}" நூல் மீண்டும் கையிருப்பில் வரும்போது எனக்குத் தெரிவிக்கவும்.`
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#0A6847] hover:bg-[#085237] text-white text-xs sm:text-sm font-bold shadow-xs transition-colors font-tamil"
            >
              <MessageCircle className="h-4 w-4 shrink-0" />
              <span>
                {isTa ? "கையிருப்பு வந்ததும் அறிவிக்கவும் (WhatsApp)" : "Tell me when it's back"}
              </span>
            </a>
          </div>
        )}

        {/* Quantity + Dual Purchase Actions */}
        {!isSoldOut && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <QuantitySelector
                value={quantity}
                min={1}
                max={book.stock}
                onChange={setQuantity}
                locale={locale}
              />

              {/* Wishlist Heart Toggle Button (min 48x48px touch target) */}
              <button
                type="button"
                onClick={handleToggleWishlist}
                className={cn(
                  "min-h-[48px] min-w-[48px] h-12 w-12 rounded-2xl border flex items-center justify-center transition-all cursor-pointer active:scale-95 shrink-0 shadow-2xs",
                  isSaved
                    ? "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-800"
                    : "border-black/15 dark:border-white/15 text-zinc-600 dark:text-zinc-300 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-700 hover:bg-rose-50/50 dark:hover:bg-rose-950/30"
                )}
                aria-label={
                  isSaved
                    ? isTa ? `${book.title} — விருப்பப்பட்டியலிலிருந்து நீக்குக` : `Remove ${book.titleEn} from wishlist`
                    : isTa ? `${book.title} — விருப்பப்பட்டியலில் சேர்க்க` : `Add ${book.titleEn} to wishlist`
                }
                title={isSaved ? (isTa ? "விருப்பத்தில் உள்ளது" : "In Wishlist") : (isTa ? "விருப்பப்பட்டியல்" : "Add to Wishlist")}
              >
                <Heart className={cn("h-5 w-5", isSaved && "fill-rose-600 text-rose-600 scale-110")} />
              </button>

              <button
                type="button"
                onClick={handleAddToCart}
                className="min-h-[48px] px-5 rounded-2xl border-2 border-[#0A6847] dark:border-emerald-500 text-[#0A6847] dark:text-emerald-400 hover:bg-[#0A6847]/10 dark:hover:bg-emerald-500/20 font-bold text-sm sm:text-base flex items-center justify-center gap-2 shadow-xs transition-all active:scale-[0.98] font-tamil cursor-pointer"
              >
                <ShoppingBag className="h-5 w-5 shrink-0" />
                <span>{isTa ? "கூடையில் சேர்" : "Add to Cart"}</span>
              </button>
              <button
                type="button"
                onClick={handleBuyNow}
                className="flex-1 min-h-[48px] px-6 rounded-2xl bg-[#0A6847] hover:bg-[#085237] dark:bg-[#0D5C3A] dark:hover:bg-[#0A6847] text-white font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 shadow-md transition-all active:scale-[0.98] font-tamil cursor-pointer"
              >
                <CreditCard className="h-5 w-5 shrink-0" />
                <span className="font-tamil">
                  {isTa
                    ? `இப்போதே வாங்குக (${formatINR((book.discountPrice ?? book.price) * quantity)})`
                    : `Buy Now (${formatINR((book.discountPrice ?? book.price) * quantity)})`}
                </span>
              </button>
            </div>

            {/* Fast Delivery Timeline Reassurance + Pincode Checker */}
            <div className="p-3 rounded-xl bg-black/[0.02] dark:bg-white/[0.04] border border-black/8 dark:border-white/10 space-y-2.5 text-xs text-zinc-700 dark:text-zinc-200 font-tamil">
              <div className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-[#0A6847] dark:text-emerald-400 shrink-0" />
                <span>
                  {isTa
                    ? "தமிழ்நாடு: 2-3 நாட்களில் ST கூரியர் / விரைவு அஞ்சல் வழி விரைவு வழங்கல்"
                    : "Tamil Nadu: 2-3 Days Fast Delivery via ST Courier / India Post"}
                </span>
              </div>

              {FEATURE_FLAGS.productPincodeDeliveryEstimate && (
                <div className="pt-2 border-t border-black/6 dark:border-white/10 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="book-pincode-eta"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[#0A6847] dark:text-emerald-400 shrink-0" />
                      <span>{isTa ? "அஞ்சல் குறியீடு (PIN) சரிபார்க்க:" : "Check delivery by PIN:"}</span>
                    </label>
                    <input
                      id="book-pincode-eta"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={pincodeInput}
                      onChange={(e) => setPincodeInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="600001"
                      className="w-28 min-h-[44px] px-3 py-1.5 rounded-lg border border-black/15 dark:border-white/15 bg-white dark:bg-zinc-900 text-base sm:text-xs font-mono text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#0A6847]/40"
                    />
                  </div>
                  {pincodeInput.trim().length > 0 && pincodeInput.trim().length < 6 && (
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {isTa ? "6 இலக்க இந்திய PIN குறியீட்டை உள்ளிடவும்" : "Enter a valid 6-digit Indian PIN code"}
                    </p>
                  )}
                  {pincodeInput.trim().length === 6 && !isValidIndianPincode(pincodeInput) && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 font-semibold">
                      {isTa ? "செல்லுபடியாகாத அஞ்சல் குறியீடு" : "Invalid 6-digit PIN code"}
                    </p>
                  )}
                  {pincodeCheck?.valid && (
                    <p className="text-[11px] text-[#0A6847] dark:text-emerald-400 font-semibold">
                      {isTa ? pincodeCheck.etaTa : pincodeCheck.etaEn} •{" "}
                      {isTa ? `அஞ்சல் கட்டணம்: ₹${pincodeCheck.fee}` : `Shipping: ₹${pincodeCheck.fee}`} (
                      {isTa ? pincodeCheck.carrierTa : pincodeCheck.carrierEn})
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* One-tap WhatsApp Order & Share Actions */}
            {FEATURE_FLAGS.productWhatsappShareAndAsk && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={getWhatsAppOrderUrl(
                    book.title,
                    book.discountPrice ?? book.price,
                    book.slug,
                    quantity
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl border border-[#0A6847]/30 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/40 text-[#0A6847] dark:text-emerald-300 hover:bg-emerald-100/70 text-xs font-bold transition-colors font-tamil"
                >
                  <MessageCircle className="h-4 w-4 shrink-0" />
                  <span>{isTa ? "WhatsApp வழி வாங்க / கேட்க" : "Ask / Order via WhatsApp"}</span>
                </a>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `${isTa ? book.title : book.titleEn} — ${formatINR(book.discountPrice ?? book.price)} https://methagukalanjiyam.in/books/${book.slug}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-black/12 dark:border-white/15 text-zinc-700 dark:text-zinc-200 hover:bg-black/5 dark:hover:bg-white/10 text-xs font-semibold transition-colors font-tamil"
                >
                  <Share2 className="h-4 w-4 shrink-0" />
                  <span>{isTa ? "WhatsApp-ல் பகிர்க" : "Share on WhatsApp"}</span>
                </a>
              </div>
            )}

            {/* Trust Strip (Compact Config-Driven 4-Badge Guarantee) */}
            {FEATURE_FLAGS.productTrustStrip && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {TRUST_STRIP_ITEMS.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-white/70 dark:bg-zinc-900/60 border border-black/8 dark:border-white/10 space-y-0.5"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#0A6847] dark:text-emerald-400 font-tamil">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>{isTa ? item.titleTa : item.titleEn}</span>
                    </div>
                    <p className="text-[10px] text-zinc-600 dark:text-zinc-400 font-tamil">
                      {isTa ? item.descTa : item.descEn}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {/* Trust Signals near Primary CTA */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[#555555] dark:text-zinc-400 font-tamil">
              <Link
                href="/certificate"
                className="inline-flex items-center gap-1.5 text-[#0A6847] dark:text-emerald-400 hover:underline font-semibold"
              >
                <ArchivalWaxSealIcon className="h-3.5 w-3.5" />
                <span>{isTa ? "அரசு MSME பதிவு: UDYAM-TN-18-0101323" : "Govt. MSME Verified"}</span>
              </Link>
              <Link
                href="/supporters"
                className="inline-flex items-center gap-1 text-[#555555] dark:text-zinc-300 hover:text-[#111111] dark:hover:text-white hover:underline"
              >
                <span>{isTa ? "களஞ்சிய ஆதரவாளர்கள் குழு" : "Archives Patrons"}</span>
              </Link>
            </div>
          </div>
        )}

        {/* Shipping Fee Notice */}
        <div className="flex items-center gap-3 pt-3 border-t border-black/5 dark:border-white/10 text-xs text-[#555555] dark:text-zinc-300 font-medium">
          <PostalSealIcon className="h-4 w-4 text-[#0A6847] dark:text-emerald-400 shrink-0" />
          <span className="font-tamil">
            {shippingRegion === "other-india"
              ? isTa
                ? "பிற இந்திய மாநிலங்களுக்கு ₹100 அஞ்சல் கட்டணம் • விரைவு அஞ்சல் வழி வழங்கல்"
                : "Flat ₹100 shipping to other Indian states via Speed Post"
              : shippingRegion === "diaspora"
              ? isTa
                ? "வெளிநாட்டுப் பார்சல் அஞ்சல் கட்டணம் எடைக்கேற்ப நிர்ணயிக்கப்படும் (DHL / India Post)"
                : "International diaspora shipping calculated by parcel weight via DHL / India Post"
              : isTa
              ? "தமிழ்நாடு முழுவதும் ₹60 அஞ்சல் கட்டணம் • ST கூரியர் / இந்திய அஞ்சல் வழி வழங்கல்"
              : "Flat ₹60 shipping across Tamil Nadu via ST Courier / India Post"}
          </span>
        </div>

        {/* Purchase Policy Notice: In-Site Purchase & Overseas Support */}
        <div className="p-2.5 rounded-xl bg-[#0A6847]/5 dark:bg-emerald-950/60 border border-[#0A6847]/15 dark:border-emerald-700/50 flex items-start gap-2 text-xs text-[#0A6847] dark:text-emerald-300 font-tamil">
          <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-[#0A6847] dark:text-emerald-400" />
          <div className="leading-snug text-neutral-800 dark:text-zinc-200">
            <span className="font-bold text-[#0A6847] dark:text-emerald-300">
              {isTa ? "இணையதள நேரடி கொள்முதல்:" : "On-Site Direct Purchase:"}{" "}
            </span>
            <span>
              {isTa
                ? "கூடையில் சேர்த்து UPI / Card மூலம் பாதுகாப்பாக வாங்கலாம்."
                : "Add to cart and purchase directly via UPI or Cards."}{" "}
            </span>
            <span className="text-neutral-700 dark:text-zinc-300">
              {isTa
                ? "(உதவி தேவையா? நேரடி உதவி மற்றும் வெளிநாட்டு ஆர்டர்களுக்கு வாட்ஸ்அப் வழியாகவும் தொடர்பு கொள்ளலாம்)."
                : "(Need help? Domestic and overseas readers can also connect with us via WhatsApp)."}
            </span>
          </div>
        </div>
      </GlassPanel>

      {/* Tabs: Apple HIG Segmented Control */}
      <div className="space-y-4">
        <div
          className="p-1 rounded-2xl bg-black/[0.04] dark:bg-white/[0.06] backdrop-blur-md border border-black/[0.08] dark:border-white/[0.1] flex items-center gap-1 w-fit shadow-2xs"
          role="tablist"
        >
          {(["description", "details"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={cn(
                "min-h-[40px] px-5 py-2 text-xs sm:text-sm font-semibold transition-all rounded-xl cursor-pointer font-tamil active:scale-[0.98]",
                activeTab === tab
                  ? "bg-[#0A6847] dark:bg-[#0D5C3A] text-white shadow-xs font-bold"
                  : "text-zinc-700 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-white hover:bg-black/[0.03] dark:hover:bg-white/[0.06]"
              )}
            >
              {tab === "description"
                ? isTa
                  ? "நூல் குறிப்பு (Synopsis)"
                  : "Synopsis"
                : isTa
                ? "ஆவண விவரக்குறிப்பு (Metadata)"
                : "Archival Specifications"}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div className="py-2">
          {activeTab === "description" ? (
            <div className="prose prose-sm max-w-none space-y-4">
              {book.slug === "dhisai-thavara-kanai" && (
                <div className="relative w-36 aspect-[4/5] rounded-xl overflow-hidden sm:float-right sm:ml-4 mb-3 border border-black/10 shadow-md">
                  <Image
                    src={getSupabaseStorageUrl("books", "thalapathi-vinayagam.webp")}
                    alt="தளபதி விநாயகம் வரலாற்றுப் படம்"
                    fill
                    sizes="144px"
                    className="object-cover"
                  />
                </div>
              )}
              {book.author.includes("சாந்தி நேசக்கரம்") && (
                <div className="inline-flex items-center gap-2 p-2 rounded-xl bg-amber-50/90 dark:bg-amber-950/60 border border-amber-200/70 dark:border-amber-700/50 mb-2">
                  <Image
                    src={getSupabaseStorageUrl("books", "saanthi-nesakaram.webp")}
                    alt="சாந்தி நேசக்கரம் பதிப்பக முத்திரை"
                    width={32}
                    height={28}
                    className="object-contain"
                  />
                  <span className="text-xs font-tamil font-bold text-amber-950 dark:text-amber-200">
                    {isTa ? "சாந்தி நேசக்கரம் வரலாற்றுப் பதிப்பகம்" : "Saanthi Nesakaram Archival Publication"}
                  </span>
                </div>
              )}
              <p className="text-sm sm:text-base text-[#222222] dark:text-zinc-200 leading-[1.8] font-tamil whitespace-pre-line text-pretty">
                {localized(book, "description", locale)}
              </p>
            </div>
          ) : (
            <div className="space-y-1 bg-white dark:bg-zinc-900 rounded-2xl border border-black/8 dark:border-white/10 p-4">
              {[
                { labelTa: "நூல் பதிவு எண்", labelEn: "Archival ID", value: `MK-ARCH-${book.id.padStart(4, "0")}` },
                { labelTa: "வெளியீட்டு ஆண்டு", labelEn: "Publication Year", value: book.year },
                { labelTa: "பக்கங்களின் எண்ணிக்கை", labelEn: "Page Count", value: book.pages ? `${book.pages} பக்கங்கள்` : undefined },
                { labelTa: "பதிப்பகம்", labelEn: "Publisher", value: localized(book, "publisher", locale) },
                { labelTa: "வகைப்பாடு", labelEn: "Taxonomy Genre", value: localized(book, "category", locale) },
                { labelTa: "மொழி", labelEn: "Language", value: isTa ? "தமிழ் / English" : "Tamil / English" },
                { labelTa: "நூல் வடிவம்", labelEn: "Binding", value: isTa ? "அரிய ஆவண மறுபதிப்பு (Archival Monograph)" : "Archival Edition" },
                { labelTa: "ஆவண நம்பகத்தன்மை", labelEn: "Provenance", value: isTa ? "100% சரிபார்க்கப்பட்ட வரலாற்றுத் தரவு" : "100% Archival Verified" },
              ]
                .filter((item) => item.value)
                .map((item) => (
                  <div key={item.labelEn} className="flex items-center justify-between py-2.5 border-b border-black/5 dark:border-white/10 last:border-0 text-xs">
                    <span className="font-semibold text-[#555555] dark:text-zinc-400 font-tamil shrink-0">
                      {isTa ? item.labelTa : item.labelEn}
                    </span>
                    <span className="font-bold text-[#111111] dark:text-zinc-100 font-tamil text-right">
                      {item.value}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* ============================================================
          STICKY MOBILE ACTION BAR (Mobile Ergonomics & CRO)
          ============================================================ */}
      {!isSoldOut && (
        <aside
          aria-label={isTa ? "விரைவு வாங்கு பலகை" : "Quick Purchase Bar"}
          className="fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#121110]/95 backdrop-blur-xl border-t border-black/10 dark:border-white/10 px-4 py-2.5 sm:hidden flex items-center justify-between gap-2.5 shadow-2xl"
          style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <div className="relative h-11 w-8 rounded-lg overflow-hidden border border-black/10 dark:border-white/10 shrink-0 shadow-2xs">
              <Image
                src={imgSrc}
                alt={book.title}
                fill
                sizes="32px"
                className="object-cover"
                onError={() => setImgSrc("/images/books/book-placeholder.webp")}
              />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate font-tamil leading-tight">
                {isTa ? book.title : book.titleEn}
              </div>
              <div className="text-xs font-black text-[#0A6847] dark:text-emerald-400 font-mono mt-0.5">
                {formatINR(book.discountPrice ?? book.price)}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Mobile Sticky Wishlist Heart (44x44px touch target) */}
            <button
              type="button"
              onClick={handleToggleWishlist}
              aria-label={
                isSaved
                  ? isTa ? `${book.title} — விருப்பப்பட்டியலிலிருந்து நீக்குக` : `Remove ${book.titleEn} from wishlist`
                  : isTa ? `${book.title} — விருப்பப்பட்டியலில் சேர்க்க` : `Add ${book.titleEn} to wishlist`
              }
              title={isSaved ? (isTa ? "விருப்பத்தில் உள்ளது" : "In Wishlist") : (isTa ? "விருப்பப்பட்டியல்" : "Add to Wishlist")}
              className={cn(
                "min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl border flex items-center justify-center active:scale-95 transition-all cursor-pointer shrink-0",
                isSaved
                  ? "bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-800"
                  : "border-black/15 dark:border-white/15 text-zinc-600 dark:text-zinc-300 hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-700"
              )}
            >
              <Heart className={cn("h-4.5 w-4.5 shrink-0", isSaved && "fill-rose-600 text-rose-600 scale-110")} />
            </button>

            {/* Mobile Sticky Add to Cart (44x44px touch target) */}
            <button
              type="button"
              onClick={handleAddToCart}
              aria-label={isTa ? "கூடையில் சேர்க்க" : "Add to Cart"}
              title={isTa ? "கூடையில் சேர்க்க" : "Add to Cart"}
              className="min-h-[44px] min-w-[44px] h-11 w-11 rounded-xl border border-[#0A6847]/30 dark:border-emerald-500/40 text-[#0A6847] dark:text-emerald-400 bg-[#0A6847]/5 dark:bg-emerald-500/10 hover:bg-[#0A6847]/15 dark:hover:bg-emerald-500/20 font-bold text-xs flex items-center justify-center active:scale-95 transition-all font-tamil cursor-pointer shrink-0"
            >
              <ShoppingBag className="h-4.5 w-4.5 shrink-0" />
            </button>

            {/* Mobile Sticky Buy Now */}
            <button
              type="button"
              onClick={handleBuyNow}
              aria-label={isTa ? "இப்போதே வாங்குக" : "Buy Now"}
              className="min-h-[44px] px-4 rounded-xl bg-[#0A6847] hover:bg-[#085237] dark:bg-[#0D5C3A] dark:hover:bg-[#0A6847] text-white font-bold text-xs flex items-center gap-1.5 shadow-md active:scale-95 transition-all shrink-0 font-tamil cursor-pointer"
            >
              <CreditCard className="h-4 w-4 shrink-0" />
              <span>{isTa ? "வாங்க" : "Buy Now"}</span>
            </button>
          </div>
        </aside>
      )}
    </>
  );
}

export default BookDetailClient;
