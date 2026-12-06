import { NextResponse } from "next/server";
import { issueFormSubmitToken } from "@/lib/abuse-protection";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { form_token: issueFormSubmitToken() },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
