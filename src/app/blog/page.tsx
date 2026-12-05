import * as React from "react";
import type { Metadata } from "next";
import { BlogCatalogClient } from "@/components/blog/BlogCatalogClient";
import { fetchActiveAnnouncements, type AnnouncementItem } from "@/lib/announcements";
import { fetchBlogCategories, toArticleCategoryOptions } from "@/lib/blog-categories";
import { safeJsonLdStringify } from "@/lib/sanitize";
import { createClient } from "@/lib/supabase/server";
import type { ArticleCardData } from "@/components/blog/ArticleCard";
import type { CategoryOption } from "@/components/ui/CategoryPills";
import { resolveBilingualPair } from "@/lib/i18n";
import {
  mergeBlogPostsAndLegacyBlogs,
  resolveArticleCategoryPair,
  resolveArticleExcerpt,
  resolveBlogCoverUrl,
} from "@/lib/blog-utils";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "செய்திகள் & ஆவணப் பதிவுகள் — Articles, News & Archival Records | மேதகு களஞ்சியம்",
  description:
    "தமிழீழ விடுதலைப் போராட்ட வரலாற்று ஆவணங்கள், நினைவுக் குறிப்புகள், கள ஆய்வுக் கட்டுரைகள் மற்றும் அதிகாரப்பூர்வ அறிவிப்புகள்.",
  alternates: {
    canonical: "https://methagukalanjiyam.in/blog",
  },
  openGraph: {
    title: "செய்திகள் & ஆவணப் பதிவுகள் — Articles & Archival Records",
    description:
      "தமிழீழ விடுதலைப் போராட்ட வரலாற்று ஆவணங்கள், நினைவுக் குறிப்புகள் மற்றும் வரலாற்று ஆய்வுக் கட்டுரைகள்.",
    url: "https://methagukalanjiyam.in/blog",
    siteName: "மேதகு களஞ்சியம்",
    locale: "ta_IN",
    type: "website",
    images: [
      {
        url: "/images/brand/banner-1200.webp",
        width: 1200,
        height: 675,
        alt: "மேதகு களஞ்சியம் கட்டுரைகள்",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "செய்திகள் & ஆவணப் பதிவுகள் — Articles & Archival Records",
    description: "தமிழீழ விடுதலைப் போராட்ட வரலாற்று ஆவணங்கள் மற்றும் ஆய்வுக் கட்டுரைகள்.",
    images: ["/images/brand/banner-1200.webp"],
  },
};

export default async function BlogPage() {
  let initialArticles: ArticleCardData[] | undefined;
  let initialAnnouncements: AnnouncementItem[] | undefined;
  let initialCategories: CategoryOption[] | undefined;

  try {
    const supabase = await createClient();
    const [{ data: dbPosts }, { data: legacyBlogs }, announcements, managedCategories] =
      await Promise.all([
        supabase.from("blog_posts")
          .select("*")
          .eq("status", "published")
          .order("created_at", { ascending: false })
          .order("published_at", { ascending: false, nullsFirst: false }),
        supabase.from("blogs")
          .select("*")
          .eq("is_published", true)
          .order("created_at", { ascending: false })
          .order("published_at", { ascending: false, nullsFirst: false }),
        fetchActiveAnnouncements(supabase),
        fetchBlogCategories(supabase),
      ]);

    initialAnnouncements = announcements;
    initialCategories = toArticleCategoryOptions(managedCategories).map((opt) => ({
      slug: opt.slug,
      labelTa: opt.labelTa,
      labelEn: opt.labelEn,
      aliases: opt.aliases,
    }));

    const combinedPosts = mergeBlogPostsAndLegacyBlogs(dbPosts || [], legacyBlogs || []);

    if (combinedPosts.length > 0) {
      initialArticles = combinedPosts.map((raw) => {
        const p = raw as { slug?: string; title?: string; seo_title?: string; title_ta?: string; title_en?: string; excerpt?: string; seo_description?: string; excerpt_ta?: string; excerpt_en?: string; body?: string; body_ta?: string; body_en?: string; cover_image_url?: string; cover_image?: string; cover_alt_ta?: string; cover_alt_en?: string; category_ta?: string; category_en?: string; published_at?: string; reading_time_mins?: number; sort_order?: number };
        const titlePair = resolveBilingualPair({
          en: p.title_en ?? p.seo_title,
          ta: p.title_ta,
          legacy: p.title,
        });
        const excerptPair = resolveBilingualPair({
          en: p.excerpt_en ?? p.seo_description,
          ta: p.excerpt_ta,
          legacy: p.excerpt,
        });
        const bodyPair = resolveBilingualPair({
          en: p.body_en,
          ta: p.body_ta,
          legacy: p.body,
        });
        const catPair = resolveArticleCategoryPair(p.category_en, p.category_ta);
        return {
          slug: String(p.slug || ""),
          titleTa: titlePair.ta || titlePair.en || p.title || "",
          titleEn: titlePair.en || titlePair.ta || p.title || "",
          excerptTa: resolveArticleExcerpt(excerptPair.ta || excerptPair.en, bodyPair.ta || bodyPair.en),
          excerptEn: resolveArticleExcerpt(excerptPair.en || excerptPair.ta, bodyPair.en || bodyPair.ta),
          coverImage: resolveBlogCoverUrl(p.cover_image_url || p.cover_image),
          coverAltTa: p.cover_alt_ta || undefined,
          coverAltEn: p.cover_alt_en || undefined,
          categoryTa: catPair.ta,
          categoryEn: catPair.en,
          publishedAt: (p.published_at ? p.published_at.split("T")[0] : "") || "2026-08-01",
          readingTimeMinutes: p.reading_time_mins || 5,
          featured: (p.sort_order ?? 99) <= 1,
        };
      });
    }
  } catch {
    // Keep fallback static articles
  }
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        "@id": "https://methagukalanjiyam.in/blog#collection",
        name: "செய்திகள் & ஆவணப் பதிவுகள் — Articles & Archives",
        url: "https://methagukalanjiyam.in/blog",
        description: "Historical articles, memoirs, and national archives from Methagu Kalanjiyam.",
        isPartOf: {
          "@type": "WebSite",
          "@id": "https://methagukalanjiyam.in/#website",
          name: "மேதகு களஞ்சியம்",
          url: "https://methagukalanjiyam.in",
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": "https://methagukalanjiyam.in/blog#breadcrumb",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "முகப்பு",
            item: "https://methagukalanjiyam.in",
          },
          {
            "@type": "ListItem",
            position: 2,
            name: "செய்திகள் & பதிவுகள்",
            item: "https://methagukalanjiyam.in/blog",
          },
        ],
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(jsonLd) }}
      />
      <BlogCatalogClient
        initialArticles={initialArticles}
        initialAnnouncements={initialAnnouncements}
        initialCategories={initialCategories}
      />
    </>
  );
}
