// ──────────────────────────────────────────────
// Sync Jobs — the stats and trade jobs, shared by the daily cron and the
// automatic refresh that runs when someone opens the site with old data.
// ──────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_START, toSeasonKey } from "@/lib/season";
import { syncContracts } from "@/server/services/contract-sync";
import { syncImpactStats } from "@/server/services/impact-sync";
import { FIRST_ADVANCED_SEASON } from "@/server/services/nhl-api/advanced-sync";
import { syncSeasonStats } from "@/server/services/nhl-api/current-season-sync";
import { removeMadeUpData, removeOldAlerts } from "@/server/services/remove-made-up-data";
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
export const JOB_VERSION = 6;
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

const HISTORY_JOB = "cron-history-sync";
/** 3: players need a minimum number of games to get a score */
const HISTORY_VERSION = 3;

/** Next past season to reload from the NHL, newest first; null when all are done. */
export function nextHistorySeason(done: Set<string>, start = CURRENT_SEASON_START): string | null {
  for (let year = start - 1; toSeasonKey(year) >= FIRST_ADVANCED_SEASON; year--) {
    if (!done.has(toSeasonKey(year))) return toSeasonKey(year);
  }
  return null;
}

/** Reloads one past season per run, so each run stays inside the time limit. */
async function runHistory() {
  const runs = await prisma.jobRun.findMany({
    where: { jobName: HISTORY_JOB, status: "completed" },
    select: { result: true },
  });
  const results = runs.map((r) => r.result as { season?: string; version?: number } | null);
  const season = nextHistorySeason(
    new Set(results.filter((r) => r?.version === HISTORY_VERSION).map((r) => r?.season ?? "")),
  );
  if (!season) return { season: null };
  const stats = await syncSeasonStats(season);
  // Last season's win impact stopped partway through; older ones are complete
  const impact =
    season === toSeasonKey(CURRENT_SEASON_START - 1) ? await syncImpactStats(season) : null;
  const { processed, failed } = await calculateAllValueScores(season);
  return { season, stats, impact, valueScores: { processed, failed } };
}

/** New contracts change every value score, so work those out again right away. */
async function runContracts() {
  const result = await syncContracts();
  const { processed, failed } = await calculateAllValueScores();
  return { ...result, valueScores: { processed, failed } };
}

interface Job {
  jobName: string;
  maxAgeMs: number;
  run: () => Promise<object>;
  /** Raise to force a fresh run. Defaults to JOB_VERSION. */
  version?: number;
}

export const JOBS = {
  cleanup: { jobName: "remove-made-up-data", maxAgeMs: Infinity, run: removeMadeUpData, version: 1 },
  alerts: { jobName: "remove-old-alerts", maxAgeMs: Infinity, run: removeOldAlerts, version: 1 },
  rosters: { jobName: "cron-roster-sync", maxAgeMs: 12 * HOUR, run: syncRosters },
  contracts: { jobName: "cron-contract-sync", maxAgeMs: 6 * HOUR, run: runContracts },
  stats: { jobName: "cron-stats-sync", maxAgeMs: 6 * HOUR, run: runStats },
  trades: { jobName: "cron-trade-sync", maxAgeMs: 2 * HOUR, run: syncTrades },
  impact: {
    jobName: "cron-impact-sync",
    maxAgeMs: 20 * HOUR,
    run: () => syncImpactStats(toSeasonKey(CURRENT_SEASON_START)),
  },
  // Due again straight away until every season has been reloaded
  history: { jobName: HISTORY_JOB, maxAgeMs: 0, run: runHistory, version: HISTORY_VERSION },
} satisfies Record<string, Job>;
export type JobKey = keyof typeof JOBS;
const versionOf = (key: JobKey) => (JOBS[key] as Job).version ?? JOB_VERSION;

interface RunRecord {
  status: string;
  startedAt: Date;
  completedAt: Date | null;
  result: unknown;
}

const isIncomplete = (run: RunRecord) =>
  (run.result as { incomplete?: boolean } | null)?.incomplete === true;

/** Decide from recent runs (newest first) whether an automatic run is due. */
export function isRefreshDue(
  runs: RunRecord[],
  maxAgeMs: number,
  now = Date.now(),
  version = JOB_VERSION,
): boolean {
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
      ((run.result as { version?: number } | null)?.version ?? 1) >= version,
  );
  // The history job reports no season once there is nothing left to load
  if ((good?.result as { season?: string | null } | null)?.season === null) return false;
  return !good?.completedAt || now - good.completedAt.getTime() > maxAgeMs;
}

export async function hasCompleted(key: JobKey): Promise<boolean> {
  const run = await prisma.jobRun.findFirst({
    where: { jobName: JOBS[key].jobName, status: "completed" },
    select: { id: true },
  });
  return run != null;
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
      if (!isRefreshDue(runs, maxAgeMs, Date.now(), versionOf(key))) return null;
    }
    const run = await tx.jobRun.create({ data: { jobName, status: "started" } });
    return run.id;
  });
}

export async function runJob(
  key: JobKey,
  options: { onlyIfDue?: boolean } = {},
): Promise<object | null> {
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
        result: JSON.parse(JSON.stringify({ version: versionOf(key), ...result })),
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
