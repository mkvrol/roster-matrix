// ──────────────────────────────────────────────
// Season Maintenance — keeps season keys and contract statuses consistent.
// Safe to run repeatedly: both steps are no-ops once the data is clean.
// ──────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_END, CURRENT_SEASON_START } from "@/lib/season";

// "2026-27" -> "20262027"
const CANONICAL = (col: string) =>
  `substr(${col}, 1, 4) || (substr(${col}, 1, 4)::int + 1)::text`;
const LEGACY = (col: string) => `${col} ~ '^[0-9]{4}-[0-9]{2}$'`;

// Columns the nightly sync used to write under the legacy key. Anything not
// listed (hits, blocks, ...) only exists on the canonical row and is kept.
const SKATER_COLUMNS = [
  "teamId", "gamesPlayed", "goals", "assists", "points", "plusMinus", "pim",
  "toiPerGame", "shots", "shootingPct", "faceoffPct", "gameWinningGoals",
  "overtimeGoals", "powerPlayGoals", "powerPlayAssists", "powerPlayPoints",
  "shortHandedGoals", "shortHandedAssists", "shortHandedPoints",
  "evenStrengthGoals", "evenStrengthAssists", "evenStrengthPoints",
];
const GOALIE_COLUMNS = [
  "teamId", "gamesPlayed", "gamesStarted", "wins", "losses", "otLosses",
  "savePercentage", "goalsAgainstAvg", "shotsAgainst", "saves", "shutouts",
];

/** SQL that folds legacy "YYYY-YY" rows of one stats table into "YYYYYYYY" rows. */
export function mergeStatsSql(table: string, columns: string[]): string[] {
  const set = columns.map((c) => `"${c}" = l."${c}"`).join(", ");
  return [
    `UPDATE "${table}" c SET ${set} FROM "${table}" l
       WHERE ${LEGACY('l."season"')} AND c."playerId" = l."playerId"
         AND c."season" = ${CANONICAL('l."season"')}
         AND l."gamesPlayed" >= c."gamesPlayed"`,
    `DELETE FROM "${table}" l USING "${table}" c
       WHERE ${LEGACY('l."season"')} AND c."playerId" = l."playerId"
         AND c."season" = ${CANONICAL('l."season"')}`,
    `UPDATE "${table}" SET "season" = ${CANONICAL('"season"')}
       WHERE ${LEGACY('"season"')}`,
  ];
}

export const SEASON_KEY_SQL = [
  ...mergeStatsSql("SeasonStats", SKATER_COLUMNS),
  ...mergeStatsSql("GoalieStats", GOALIE_COLUMNS),
  // Value scores have no unique key; readers already pick the newest per season.
  `UPDATE "PlayerValueScore" SET "season" = ${CANONICAL('"season"')}
     WHERE ${LEGACY('"season"')}`,
];

export async function normalizeSeasonKeys(): Promise<number> {
  const counts = await prisma.$transaction(
    SEASON_KEY_SQL.map((sql) => prisma.$executeRawUnsafe(sql)),
  );
  return counts.reduce((a, b) => a + b, 0);
}

/** Re-derive ACTIVE / FUTURE / EXPIRED from the contract's years. */
export async function refreshContractStatuses(): Promise<number> {
  const results = await prisma.$transaction([
    prisma.contract.updateMany({
      where: { startYear: { gt: CURRENT_SEASON_START }, status: { not: "FUTURE" } },
      data: { status: "FUTURE" },
    }),
    prisma.contract.updateMany({
      where: { endYear: { lt: CURRENT_SEASON_END }, status: { not: "EXPIRED" } },
      data: { status: "EXPIRED" },
    }),
    prisma.contract.updateMany({
      where: {
        startYear: { lte: CURRENT_SEASON_START },
        endYear: { gte: CURRENT_SEASON_END },
        status: { not: "ACTIVE" },
      },
      data: { status: "ACTIVE" },
    }),
  ]);
  return results.reduce((sum, r) => sum + r.count, 0);
}
