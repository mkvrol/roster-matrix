import { NextResponse } from "next/server";
import { hasCompleted, runJob, type JobKey } from "@/server/services/sync-jobs";

export const maxDuration = 300;

// In order: each job uses what the ones before it loaded. The number is how
// far into this request (in seconds) the job may still start, so that a slow
// one never gets cut off by the five-minute limit.
const ORDER: [JobKey, number][] = [
  ["cleanup", 60],
  ["alerts", 60],
  ["rosters", 120],
  ["contracts", 180],
  ["stats", 150],
  ["trades", 240],
  ["impact", 60],
  ["history", 20],
];

/**
 * Called in the background when someone opens the app (free access included).
 * Does nothing unless data is old. "more" asks the page to call again because
 * something is still waiting.
 */
export async function POST() {
  const started = Date.now();
  const updated: JobKey[] = [];
  const failed: JobKey[] = [];
  let more = false;
  for (const [key, latestStart] of ORDER) {
    // Past seasons are scored against contracts, so don't start without them
    if (key === "history" && !(await hasCompleted("contracts"))) continue;
    if (Date.now() - started > latestStart * 1000) {
      more = true;
      continue;
    }
    try {
      if (await runJob(key, { onlyIfDue: true })) {
        updated.push(key);
        if (key === "history") more = true;
      }
    } catch {
      failed.push(key); // already logged and recorded
    }
  }
  return NextResponse.json({ updated, failed, more });
}
