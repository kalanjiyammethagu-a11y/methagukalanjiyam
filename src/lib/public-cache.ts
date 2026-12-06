import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStorePublicSettings } from "@/lib/shipping";
import { allBooks } from "@/data/books";
import { mapDbBookToBookItem, type DbBookRow } from "@/lib/book-mappers";
import { fetchActiveAnnouncements } from "@/lib/announcements";
import { fetchBlogCategories } from "@/lib/blog-categories";

export const CACHE_TAGS = {
  BOOKS: "books",
  CATEGORIES: "categories",
  SETTINGS: "settings",
  BLOG_POSTS: "blog_posts",
  ARTICLE_CATEGORIES: "article_categories",
  ANNOUNCEMENTS: "announcements",
  VIDEOS: "videos",
  SUPPORTERS: "supporters",
} as const;

export function isPerfCacheEnabled(): boolean {
  return process.env.PERF_CACHE !== "off";
}

async function fetchCategoriesRaw() {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("categories")
    .select("id, name_ta, name_en, description_ta, description_en, slug, sort_order")
    .eq("is_active", true)
    .order("sort_order", { ascending: true });

  if (error || !data || data.length === 0) {
    return null;
  }
  return data;
}

const getCategoriesCachedInternal = unstable_cache(
  fetchCategoriesRaw,
  ["public-categories"],
  { revalidate: 60, tags: [CACHE_TAGS.CATEGORIES] }
);

export async function getCachedCategories() {
  return isPerfCacheEnabled() ? getCategoriesCachedInternal() : fetchCategoriesRaw();
}

const getPublicSettingsCachedInternal = unstable_cache(
  async () => getStorePublicSettings(),
  ["public-store-settings"],
  { revalidate: 60, tags: [CACHE_TAGS.SETTINGS] }
);

export async function getCachedPublicSettings() {
  return isPerfCacheEnabled() ? getPublicSettingsCachedInternal() : getStorePublicSettings();
}

async function fetchBooksRaw(params: {
  search: string;
  category: string;
  sort: string;
  limit: number;
  offset: number;
}) {
  const { search, category, sort, limit, offset } = params;
  const supabase = createAdminClient();
  const buildQuery = (bilingualSearch: boolean) => {
    const categorySelect =
      category && category !== "all"
        ? "*, categories!inner(name_ta, name_en, slug)"
        : "*, categories(name_ta, name_en, slug)";

    let qBuilder = supabase
      .from("books")
      .select(categorySelect)
      .eq("status", "published");

    if (category && category !== "all") {
      qBuilder = qBuilder.eq("categories.slug", category);
    }

    const cleanSearch = search.trim().replace(/[(),%]/g, "");
    if (cleanSearch) {
      qBuilder = qBuilder.or(
        bilingualSearch
          ? `title.ilike.%${cleanSearch}%,title_en.ilike.%${cleanSearch}%,title_ta.ilike.%${cleanSearch}%,author.ilike.%${cleanSearch}%,author_en.ilike.%${cleanSearch}%,author_ta.ilike.%${cleanSearch}%,slug.ilike.%${cleanSearch}%`
          : `title.ilike.%${cleanSearch}%,author.ilike.%${cleanSearch}%,slug.ilike.%${cleanSearch}%`
      );
    }

    if (sort === "price-low") {
      qBuilder = qBuilder.order("price", { ascending: true });
    } else if (sort === "price-high") {
      qBuilder = qBuilder.order("price", { ascending: false });
    } else if (sort === "newest") {
      qBuilder = qBuilder.order("created_at", { ascending: false });
    } else {
      qBuilder = qBuilder
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false });
    }

    return qBuilder.range(offset, offset + limit - 1);
  };

  let { data: dbBooks, error } = await buildQuery(true);
  if (
    error &&
    (error.code === "PGRST204" ||
      error.code === "42703" ||
      String(error.message || "").includes("column"))
  ) {
    ({ data: dbBooks, error } = await buildQuery(false));
  }

  if (!error && dbBooks && dbBooks.length > 0) {
    return (dbBooks as unknown as DbBookRow[]).map((b) =>
      mapDbBookToBookItem(b, allBooks.find((sb) => sb.slug === b.slug))
    );
  }
  return null;
}

export async function getCachedBooks(params: {
  search: string;
  category: string;
  sort: string;
  limit: number;
  offset: number;
}) {
  if (!isPerfCacheEnabled()) {
    return fetchBooksRaw(params);
  }
  const { search, category, sort, limit, offset } = params;
  return unstable_cache(
    async () => fetchBooksRaw(params),
    ["public-books", search, category, sort, String(limit), String(offset)],
    { revalidate: 60, tags: [CACHE_TAGS.BOOKS] }
  )();
}

async function fetchHomePageRaw() {
  const supabase = createAdminClient();
  const [
    { data: dbBooks },
    { data: dbPosts },
    { data: legacyBlogs },
    { data: dbCategories },
    liveAnnouncements,
    { data: spotlightSetting },
  ] = await Promise.all([
    supabase
      .from("books")
      .select("*, categories(name_ta, name_en, slug)")
      .eq("status", "published")
      .order("is_featured", { ascending: false })
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false }),
    supabase.from("blog_posts").select("slug, cover_image_url").eq("status", "published"),
    supabase.from("blogs").select("slug, cover_image").eq("is_published", true),
    supabase
      .from("categories")
      .select("id, slug, name_ta, name_en, description_ta, description_en, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true }),
    fetchActiveAnnouncements(supabase),
    supabase.from("site_settings").select("value").eq("key", "home_spotlight").maybeSingle(),
  ]);

  return {
    dbBooks: dbBooks || [],
    dbPosts: dbPosts || [],
    legacyBlogs: legacyBlogs || [],
    dbCategories: dbCategories || [],
    liveAnnouncements,
    spotlightSetting: spotlightSetting || null,
  };
}

const getHomePageCachedInternal = unstable_cache(
  fetchHomePageRaw,
  ["public-home-page"],
  {
    revalidate: 60,
    tags: [
      CACHE_TAGS.BOOKS,
      CACHE_TAGS.BLOG_POSTS,
      CACHE_TAGS.CATEGORIES,
      CACHE_TAGS.ANNOUNCEMENTS,
      CACHE_TAGS.SETTINGS,
    ],
  }
);

export async function getCachedHomePageData() {
  return isPerfCacheEnabled() ? getHomePageCachedInternal() : fetchHomePageRaw();
}

async function fetchBooksPageRaw() {
  const supabase = createAdminClient();
  const [{ data: dbBooks }, { data: dbCategories }] = await Promise.all([
    supabase
      .from("books")
      .select("*, categories(name_ta, name_en, slug)")
      .eq("status", "published")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false }),
    supabase
      .from("categories")
      .select("slug, name_ta, name_en, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true }),
  ]);
  return { dbBooks: dbBooks || [], dbCategories: dbCategories || [] };
}

const getBooksPageCachedInternal = unstable_cache(
  fetchBooksPageRaw,
  ["public-books-page"],
  { revalidate: 60, tags: [CACHE_TAGS.BOOKS, CACHE_TAGS.CATEGORIES] }
);

export async function getCachedBooksPageData() {
  return isPerfCacheEnabled() ? getBooksPageCachedInternal() : fetchBooksPageRaw();
}

async function fetchBlogPageRaw() {
  const supabase = createAdminClient();
  const [{ data: dbPosts }, { data: legacyBlogs }, announcements, managedCategories] =
    await Promise.all([
      supabase
        .from("blog_posts")
        .select("*")
        .eq("status", "published")
        .order("created_at", { ascending: false })
        .order("published_at", { ascending: false, nullsFirst: false }),
      supabase
        .from("blogs")
        .select("*")
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .order("published_at", { ascending: false, nullsFirst: false }),
      fetchActiveAnnouncements(supabase),
      fetchBlogCategories(supabase),
    ]);
  return {
    dbPosts: dbPosts || [],
    legacyBlogs: legacyBlogs || [],
    announcements,
    managedCategories,
  };
}

const getBlogPageCachedInternal = unstable_cache(
  fetchBlogPageRaw,
  ["public-blog-page"],
  {
    revalidate: 60,
    tags: [CACHE_TAGS.BLOG_POSTS, CACHE_TAGS.ANNOUNCEMENTS, CACHE_TAGS.ARTICLE_CATEGORIES],
  }
);

export async function getCachedBlogPageData() {
  return isPerfCacheEnabled() ? getBlogPageCachedInternal() : fetchBlogPageRaw();
}

async function fetchVideosPageRaw() {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("videos")
    .select("*")
    .eq("status", "published")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  return { data: error ? [] : data || [] };
}

const getVideosPageCachedInternal = unstable_cache(
  fetchVideosPageRaw,
  ["public-videos-page"],
  { revalidate: 60, tags: [CACHE_TAGS.VIDEOS] }
);

export async function getCachedVideosPageData() {
  return isPerfCacheEnabled() ? getVideosPageCachedInternal() : fetchVideosPageRaw();
}

async function fetchSupportersPageRaw() {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("supporters")
    .select("*")
    .eq("status", "published")
    .eq("is_active", true)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: false });
  return { data: error ? [] : data || [] };
}

const getSupportersPageCachedInternal = unstable_cache(
  fetchSupportersPageRaw,
  ["public-supporters-page"],
  { revalidate: 60, tags: [CACHE_TAGS.SUPPORTERS] }
);

export async function getCachedSupportersPageData() {
  return isPerfCacheEnabled() ? getSupportersPageCachedInternal() : fetchSupportersPageRaw();
}
