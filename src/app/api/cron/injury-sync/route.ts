import { NextResponse } from "next/server";

/**
 * Retired. The NHL API has no injury fields, so this job made ~1,500 requests
 * a day, found nothing, and got the other syncs rate limited (429).
 */
export function GET() {
  return NextResponse.json(
    { error: "Injury sync is retired: the NHL API does not provide injury data." },
    { status: 410 },
  );
}
