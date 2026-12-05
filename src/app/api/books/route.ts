import { NextRequest, NextResponse } from "next/server";
import { allBooks } from "@/data/books";
import { getCachedBooks } from "@/lib/public-cache";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search") || searchParams.get("q") || "";
    const category = searchParams.get("category") || "all";
    const sort = searchParams.get("sort") || "relevance";
    const rawLimit = Number.parseInt(searchParams.get("limit") || "50", 10);
    const rawOffset = Number.parseInt(searchParams.get("offset") || "0", 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    try {
      const mappedBooks = await getCachedBooks({ search, category, sort, limit, offset });

      if (mappedBooks && mappedBooks.length > 0) {
        return NextResponse.json(
          {
            books: mappedBooks,
            total: mappedBooks.length,
            source: "database",
          },
          {
            headers: {
              "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
            },
          }
        );
      }
    } catch {
      // Fallback to static catalog if DB query encounters an issue
    }

    // Static fallback
    let filtered = [...allBooks];
    if (category && category !== "all") {
      filtered = filtered.filter((b) => b.categorySlug === category);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (b) =>
          b.title.toLowerCase().includes(q) ||
          b.titleEn.toLowerCase().includes(q) ||
          b.author.toLowerCase().includes(q) ||
          b.authorEn.toLowerCase().includes(q)
      );
    }
    if (sort === "price-low") {
      filtered.sort((a, b) => (a.discountPrice ?? a.price) - (b.discountPrice ?? b.price));
    } else if (sort === "price-high") {
      filtered.sort((a, b) => (b.discountPrice ?? b.price) - (a.discountPrice ?? a.price));
    }

    const paginated = filtered.slice(offset, offset + limit);

    return NextResponse.json(
      {
        books: paginated,
        total: filtered.length,
        source: "fallback",
      },
      {
        headers: {
          "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
        },
      }
    );
  } catch (err: unknown) {
    console.error("GET /api/books error:", err);
    return NextResponse.json({ error: "Failed to fetch catalog" }, { status: 500 });
  }
}
