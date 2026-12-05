import { NextResponse } from "next/server";
import { getCachedPublicSettings } from "@/lib/public-cache";

export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await getCachedPublicSettings();

  return NextResponse.json(
    {
      shipping: settings.shipping,
      general: settings.general,
    },
    {
      headers: {
        "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
      },
    }
  );
}
