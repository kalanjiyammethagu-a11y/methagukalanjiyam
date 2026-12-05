import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStorePublicSettings } from "@/lib/shipping";
import { allBooks } from "@/data/books";
import { mapDbBookToBookItem, type DbBookRow } from "@/lib/book-mappers";

export const CACHE_TAGS = {
  BOOKS: "books",
  CATEGORIES: "categories",
  SETTINGS: "settings",
} as const;

export const getCachedCategories = unstable_cache(
  async () => {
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
  },
  ["public-categories"],
  { revalidate: 60, tags: [CACHE_TAGS.CATEGORIES] }
);

export const getCachedPublicSettings = unstable_cache(
  async () => {
    return getStorePublicSettings();
  },
  ["public-store-settings"],
  { revalidate: 60, tags: [CACHE_TAGS.SETTINGS] }
);

export async function getCachedBooks(params: {
  search: string;
  category: string;
  sort: string;
  limit: number;
  offset: number;
}) {
  const { search, category, sort, limit, offset } = params;
  return unstable_cache(
    async () => {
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
    },
    ["public-books", search, category, sort, String(limit), String(offset)],
    { revalidate: 60, tags: [CACHE_TAGS.BOOKS] }
  )();
}
