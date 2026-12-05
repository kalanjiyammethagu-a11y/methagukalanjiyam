import { unstable_cache } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getStorePublicSettings } from "@/lib/shipping";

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
