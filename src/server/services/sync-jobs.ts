// ──────────────────────────────────────────────
// Sync Jobs — the stats and trade jobs, shared by the daily cron and the
// automatic refresh that runs when someone opens the site with old data.
// ──────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { syncRosters } from "@/server/services/roster-sync";
import { syncStats } from "@/server/services/nhl-api/stats-sync";
import {
  normalizeSeasonKeys,
  refreshContractStatuses,
} from "@/server/services/season-maintenance";
import { syncTrades } from "@/server/services/trade-sync";
import { calculateAllValueScores } from "@/server/services/value-batch";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Raise when a job starts writing data differently, to force one fresh run. */
export const JOB_VERSION = 4;
/** Functions are killed at 5 minutes, so an older "started" run is dead. */
const RUNNING_WINDOW_MS = 6 * MINUTE;
const RETRY_AFTER_FAILURE_MS = 30 * MINUTE;

async function runStats() {
  const maintenance = {
    seasonRowsFixed: await normalizeSeasonKeys(),
    contractStatusesUpdated: await refreshContractStatuses(),
  };
  const stats = await syncStats(true);
  const { processed, skipped, failed, durationMs } = await calculateAllValueScores();
  return { maintenance, stats, valueScores: { processed, skipped, failed, durationMs } };
}

export const JOBS = {
  rosters: { jobName: "cron-roster-sync", maxAgeMs: 12 * HOUR, run: syncRosters },
  stats: { jobName: "cron-stats-sync", maxAgeMs: 6 * HOUR, run: runStats },
  trades: { jobName: "cron-trade-sync", maxAgeMs: 2 * HOUR, run: syncTrades },
} as const;
export type JobKey = keyof typeof JOBS;

interface RunRecord {
  status: string;
  startedAt: Date;
  completedAt: Date | null;
  result: unknown;
}

const isIncomplete = (run: RunRecord) =>
  (run.result as { incomplete?: boolean } | null)?.incomplete === true;

/** Decide from recent runs (newest first) whether an automatic run is due. */
export function isRefreshDue(runs: RunRecord[], maxAgeMs: number, now = Date.now()): boolean {
  const latest = runs[0];
  if (latest) {
    const age = now - latest.startedAt.getTime();
    if (latest.status === "started" && age < RUNNING_WINDOW_MS) return false;
    if (latest.status === "failed" && age < RETRY_AFTER_FAILURE_MS) return false;
    if (isIncomplete(latest) && age < RETRY_AFTER_FAILURE_MS) return false;
  }
  const good = runs.find(
    (run) =>
      run.status === "completed" &&
      !isIncomplete(run) &&
      ((run.result as { version?: number } | null)?.version ?? 1) >= JOB_VERSION,
  );
  return !good?.completedAt || now - good.completedAt.getTime() > maxAgeMs;
}

/**
 * Reserve a run. With onlyIfDue, the check and the reservation happen under a
 * database lock, so ten people opening the site together start one job.
 */
async function claimRun(key: JobKey, onlyIfDue: boolean): Promise<string | null> {
  const { jobName, maxAgeMs } = JOBS[key];
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${jobName}))`;
    if (onlyIfDue) {
      const runs = await tx.jobRun.findMany({
        where: { jobName },
        orderBy: { startedAt: "desc" },
        take: 20,
        select: { status: true, startedAt: true, completedAt: true, result: true },
      });
      if (!isRefreshDue(runs, maxAgeMs)) return null;
    }
    const run = await tx.jobRun.create({ data: { jobName, status: "started" } });
    return run.id;
  });
}

export async function runJob(key: JobKey, options: { onlyIfDue?: boolean } = {}) {
  const id = await claimRun(key, options.onlyIfDue ?? false);
  if (!id) return null;

  const started = Date.now();
  try {
    const result = await JOBS[key].run();
    await prisma.jobRun.update({
      where: { id },
      data: {
        status: "completed",
        completedAt: new Date(),
        durationMs: Date.now() - started,
        result: JSON.parse(JSON.stringify({ version: JOB_VERSION, ...result })),
      },
    });
    console.log(`[Sync] ${key} completed in ${Date.now() - started}ms`);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[Sync] ${key} failed:`, message);
    await prisma.jobRun.update({
      where: { id },
      data: {
        status: "failed",
        completedAt: new Date(),
        durationMs: Date.now() - started,
        error: message,
      },
    });
    throw error;
  }
}
