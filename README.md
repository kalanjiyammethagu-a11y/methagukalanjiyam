# மேதகு களஞ்சியம் (Methagu Kalanjiyam)

> **Rare Tamil Literature & National Historical Archives Bookstore**  
> Official Website: [https://methagukalanjiyam.in/](https://methagukalanjiyam.in/)  
> WhatsApp Helpdesk & Orders: [+91 63846 54946](https://wa.me/916384654946)  
> Govt. MSME Registration: `UDYAM-TN-18-0101323`

---

## 1. Project Overview

**மேதகு களஞ்சியம்** is a specialized, mobile-first web application engineered for authentic Tamil historical literature, archival documentation, patron records, and video archives.

### Core Architectural Decisions:
- **Hybrid Checkout & Direct Inquiry:** Authenticated storefront checkout runs through server-validated orders backed by Supabase (`orders`, `order_items`, PostgreSQL inventory RPCs) and Razorpay signature/webhook verification, alongside optional WhatsApp direct purchase inquiry links (`wa.me/916384654946`).
- **Persistent Floating Action:** A global floating WhatsApp action button is mounted on every page.
- **Mobile-First Layouts:** Tested across 360px, 768px, and 1280px viewports.
- **Tamil Typography:** Implemented with Google's `Noto_Sans_Tamil` (`font-display: swap`), strict `line-height: 1.6` for Tamil glyph legibility, and zero letter-spacing distortion.
- **High Performance:** Pre-rendered static pages, art-directed `<picture>` hero banner, and lazy-loaded click-to-play video embeds ensuring **LCP < 1.2s** on 4G and **CLS = 0.00**.

---

## 2. Tech Stack

- **Framework:** Next.js 15 (App Router)
- **Language:** TypeScript 5
- **Styling:** Tailwind CSS + Vanilla Glassmorphism utilities (`src/app/globals.css`)
- **Icons:** Lucide React
- **Fonts:** Noto Sans Tamil & Inter via `next/font/google`
- **Metadata & SEO:** JSON-LD Schema (`BookStore`, `Organization`), OpenGraph tags, semantic HTML5 landmarks

---

## 3. How to Run Locally

### Prerequisites
- Node.js 18.17+ or Node.js 20+ (tested on Node v24.13.1)
- npm, yarn, or pnpm

### Quickstart Commands
```bash
# 1. Clone or extract the project directory
cd Book

# 2. Install dependencies
npm install

# 3. Start development server (with Turbo)
npm run dev

# 4. Open in browser
# Visit http://localhost:3000
```

### Verification, Build & Preview
```bash
# Typecheck
npm run typecheck

# Run unit & behavioral regression tests
npm test

# Build production bundle
npm run build

# Start the optimized production server
npm run start
```

---

## 4. Content & Catalog Management (Supabase CMS + `/admin`)

Books, categories, announcements, blog articles, videos, supporters, and store settings are managed dynamically in PostgreSQL (Supabase) via the protected Administration Console at `/admin`:

1. **Books & Categories (`/admin/books`):** Create/edit/publish archival books, upload 2:3 WebP covers (`books` storage bucket), manage gallery images, toggle featured best-sellers, reorder books, and assign categories (`categories` table). Only `status = "published"` and `is_active = true` books are visible and purchasable on the storefront.
2. **Blog Articles, Categories & Announcements (`/admin/articles`):** Manage bilingual Tamil/English archival essays (`blog_posts` + legacy `blogs`), editable blog categories (`site_settings.blog_categories`), and home-page announcements (`announcements` / `site_settings.recent_announcements`).
3. **Videos & Supporters (`/admin/videos`, `/admin/supporters`):** Manage Odysee/YouTube embeds or uploaded MP4s and reorder supporters/members.
4. **Orders, Courier Tracking & ERPNext Sync (`/admin/orders`, `/admin/erp`):** Update ST Courier / Speed Post tracking IDs, status timelines, and sync book stock/orders with ERPNext (`ERP_URL`).
5. **Database Migrations (`supabase/migrations/`):** Apply schema and RPC updates (`001` through `028_audit_remediation_p0.sql`) cleanly in Supabase before deploying.

---

## 6. Authentication & Security Architecture

### A. Dedicated Admin Gate (Two-Step Verification)
- **Route:** `/admin/login` (isolated minimal layout with no public chrome).
- **Two-Step Verification:**
  1. Step 1: Administrator email & password authentication.
  2. Step 2: 6-digit CSPRNG OTP sent to the administrator's email via Resend (10-minute expiry, max 5 attempts, single-use, 60s resend cooldown).
- **Session Control:** Shorter admin session lifetime (2-hour idle / 8-hour absolute timeout) with strict server-side session revocation in `admin_sessions`.
- **Public UI Isolation:** Zero admin links in public navigation or footer. Admin routes are set to `noindex, nofollow` via meta robots and `robots.txt`.

### B. Manual Admin Provisioning (SQL-Free CLI Script)
Administrators can **only** be created or updated through the secure CLI script. Public registration endpoints cannot create or elevate users to admin status.

```bash
# Interactive mode (prompts for email and masked password):
npm run admin:create

# Non-interactive / CI provisioning via environment variables:
ADMIN_EMAIL=security@domain.com ADMIN_PASSWORD="StrongPassword123!" npm run admin:create

# Reset credentials / re-assert an existing administrator:
npm run admin:create -- --overwrite

# Production provisioning requires explicit flag:
npm run admin:create -- --force-production
```

### C. User Registration with Email Verification (Resend)
- **Routes:** `/signup` (multi-step progress wizard with live password strength meters) and `/verify-email`.
- **Unverified State:** New signups are created as `unverified` (`email_confirm: false`). Unverified users cannot log in or access protected features.
- **Account Enumeration Defense:** Submitting an existing email returns an identical success response while dispatching an internal "Account already exists" notification to the registered inbox.
- **Single-Use Confirmation Token:** 24-hour cryptographic token stored hashed with SHA-256 in `user_verification_tokens`.
