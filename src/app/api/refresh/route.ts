import { NextResponse } from "next/server";
import { runJob, type JobKey } from "@/server/services/sync-jobs";

export const maxDuration = 300;

/**
 * Called in the background when a signed-in user (demo included) opens the
 * app. Sign-in is enforced by the middleware. Does nothing unless data is old.
 */
export async function POST() {
  const updated: JobKey[] = [];
  const failed: JobKey[] = [];
  for (const key of ["rosters", "stats", "trades"] as const) {
    try {
      if (await runJob(key, { onlyIfDue: true })) updated.push(key);
    } catch {
      failed.push(key); // already logged and recorded
    }
  }
  return NextResponse.json({ updated, failed });
}
