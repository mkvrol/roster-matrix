// ──────────────────────────────────────────────
// One-time cleanup of invented records. The original setup scripts filled the
// database with random advanced stats, value scores, trades and injuries.
// Contracts, injuries, picks and signings are replaced by the contract sync.
// ──────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_START, toSeasonKey } from "@/lib/season";

const SAMPLE_LISTS = ["Elite Value Targets", "Overpaid & At Risk", "ELC Stars — Next Contract Watch"];
const SAMPLE_TRADES = [
  "Blockbuster: Marner to Colorado",
  "Cap Dump: Huberdeau Salary Offload",
  "Deadline Rental: Kane to Contender",
];

/** Real trades carry the NHL story's slug, or the roster move they came from. */
export function isRealTransaction(involved: unknown): boolean {
  if (Array.isArray(involved)) {
    return involved.length > 0 && involved.every((p) => p?.fromTeamId && p?.toTeamId);
  }
  const v = involved as { sourceSlug?: unknown; signing?: unknown } | null;
  return typeof v?.sourceSlug === "string" || v?.signing != null;
}

export async function removeMadeUpData() {
  const current = toSeasonKey(CURRENT_SEASON_START);
  const transactions = await prisma.transaction.findMany({
    select: { id: true, playersInvolved: true },
  });
  const fakes = transactions.filter((t) => !isRealTransaction(t.playersInvolved)).map((t) => t.id);

  const [advanced, scores, removedTransactions, , , , , events] = await prisma.$transaction([
    prisma.advancedStats.deleteMany({}),
    prisma.playerValueScore.deleteMany({ where: { season: { not: current } } }),
    prisma.transaction.deleteMany({ where: { id: { in: fakes } } }),
    prisma.goalieStats.updateMany({
      data: {
        qualityStarts: null, qualityStartPct: null, goalsAboveExpected: null,
        highDangerSavePct: null, mediumDangerSavePct: null, lowDangerSavePct: null,
      },
    }),
    // Ice time on special teams was guessed for seasons before the NHL reports
    prisma.seasonStats.updateMany({
      where: { season: { lt: "20092010" } },
      data: { powerPlayToi: null, shortHandedToi: null },
    }),
    prisma.watchListPlayer.updateMany({
      where: { watchList: { name: { in: SAMPLE_LISTS } } },
      data: { scoreWhenAdded: null },
    }),
    prisma.tradeScenario.deleteMany({ where: { name: { in: SAMPLE_TRADES } } }),
    // Sample visits were stamped on the exact minute; real ones never are
    prisma.$executeRaw`DELETE FROM "AnalyticsEvent" WHERE extract(second from "timestamp") = 0`,
  ]);
  return {
    advancedStats: advanced.count,
    pastValueScores: scores.count,
    transactions: removedTransactions.count,
    analyticsEvents: events,
  };
}

/** Every score alert so far compared a player with a random starting score. */
export async function removeOldAlerts() {
  const { count } = await prisma.notification.deleteMany({ where: { type: "SCORE_CHANGE" } });
  return { alerts: count };
}
