import { NextRequest, NextResponse } from "next/server";
import { runJob } from "@/server/services/sync-jobs";
import { verifyCronAuth } from "../_auth";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!(await verifyCronAuth(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runJob("contracts"));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: `Contract sync failed: ${message}` }, { status: 500 });
  }
}
