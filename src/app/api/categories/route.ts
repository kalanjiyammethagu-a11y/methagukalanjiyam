import { NextRequest, NextResponse } from "next/server";
import { getCachedCategories } from "@/lib/public-cache";

export const dynamic = "force-dynamic";

const defaultCategories = [
  { slug: "history", name_ta: "வரலாறு", name_en: "History", sort_order: 1 },
  { slug: "archives", name_ta: "ஆவணத் தொகுப்பு", name_en: "Archives", sort_order: 2 },
  { slug: "memoirs", name_ta: "நினைவுக் குறிப்பு", name_en: "Memoirs", sort_order: 3 },
  { slug: "biographies", name_ta: "வாழ்க்கை வரலாறு", name_en: "Biographies", sort_order: 4 },
  { slug: "political", name_ta: "அரசியல்", name_en: "Political", sort_order: 5 },
];

export async function GET(_req: NextRequest) {
  try {
    try {
      const categories = await getCachedCategories();

      if (categories && categories.length > 0) {
        return NextResponse.json({ categories }, {
          headers: {
            "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
          },
        });
      }
    } catch {
      // Fallback if DB is disconnected
    }

    return NextResponse.json({ categories: defaultCategories }, {
      headers: {
        "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      },
    });
  } catch (err: unknown) {
    console.error("GET /api/categories error:", err);
    return NextResponse.json({ categories: defaultCategories });
  }
}
