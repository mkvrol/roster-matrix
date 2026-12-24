// ──────────────────────────────────────────────
// Advanced Stats Sync — possession, on-ice and goalie numbers as published by
// the NHL. Nothing here is estimated: a number the NHL doesn't publish (such
// as expected goals) stays null and is never shown.
// ──────────────────────────────────────────────

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fetchReport, inBatches, num, optDec, type Row } from "./current-season-sync";
import { fetchNhl } from "./nhl-fetch";

type PlayerRef = { id: string; currentTeamId: string | null };
type Reports = Record<
  "percentages" | "shooting" | "goalsForAgainst" | "rates" | "penalties",
  Map<number, Row>
>;

/** First seasons the NHL publishes these for. */
export const FIRST_ADVANCED_SEASON = "20092010";
const FIRST_SHOT_LOCATION_SEASON = "20212022";

const isNum = (v: unknown): v is number => typeof v === "number";

export function advancedRow(id: number, r: Reports, pp?: Row, pk?: Row) {
  const pct = r.percentages.get(id);
  const shooting = r.shooting.get(id);
  const rates = r.rates.get(id);
  const penalties = r.penalties.get(id);
  // The NHL gives offensive starts as a share of offensive + defensive ones
  const zone = pct?.zoneStartPct5v5;
  return {
    corsiFor: optDec(shooting?.satFor),
    corsiAgainst: optDec(shooting?.satAgainst),
    corsiForPct: optDec(pct?.satPercentage, 100),
    fenwickForPct: optDec(pct?.usatPercentage, 100),
    relCorsiForPct: optDec(pct?.satRelative, 100),
    goalsForPct: optDec(r.goalsForAgainst.get(id)?.evenStrengthGoalsForPct, 100),
    offensiveZoneStartPct: optDec(zone, 100),
    defensiveZoneStartPct: isNum(zone) ? optDec(1 - zone, 100) : null,
    onIceShootingPct: optDec(pct?.shootingPct5v5, 100),
    onIceSavePct: optDec(pct?.skaterSavePct5v5, 1, 3),
    pdo: optDec(pct?.skaterShootingPlusSavePct5v5, 100, 3),
    fiveOnFiveTOIPerGP: optDec(pct?.timeOnIcePerGame5v5, 1 / 60),
    ppTOIPerGP: optDec(pp?.ppTimeOnIcePerGame, 1 / 60),
    pkTOIPerGP: optDec(pk?.shTimeOnIcePerGame, 1 / 60),
    goalsPer60: optDec(rates?.goalsPer605v5),
    pointsPer60: optDec(rates?.pointsPer605v5),
    penaltyDifferential: isNum(penalties?.netPenalties) ? penalties.netPenalties : null,
  };
}

/** League save percentage: every goalie's saves over every goalie's shots. */
export function leagueSavePct(goalies: Iterable<Row>): number | null {
  let saves = 0;
  let shots = 0;
  for (const g of Array.from(goalies)) {
    saves += num(g.saves);
    shots += num(g.shotsAgainst);
  }
  return shots > 0 ? saves / shots : null;
}

interface GoalieDetail {
  shotLocationSummary?: { locationCode: string; savePctg?: number | null }[];
}

async function shotLocations(id: number, season: string) {
  const detail = await fetchNhl<GoalieDetail>(
    `https://api-web.nhle.com/v1/edge/goalie-detail/${id}/${season}/2`,
  );
  const at = (code: string) =>
    optDec(detail.shotLocationSummary?.find((l) => l.locationCode === code)?.savePctg, 1, 4);
  return {
    highDangerSavePct: at("high"),
    mediumDangerSavePct: at("mid"),
    lowDangerSavePct: at("long"),
  };
}

export async function syncAdvancedStats(
  season: string,
  skaters: Map<number, Row>,
  powerPlay: Map<number, Row>,
  penaltyKill: Map<number, Row>,
  goalies: Map<number, Row>,
  players: Map<number, PlayerRef>,
  teamIdFor: (row: Row, fallback: string | null) => string | null,
): Promise<void> {
  if (season >= FIRST_ADVANCED_SEASON) {
    const [percentages, shooting, goalsForAgainst, rates, penalties] = await Promise.all([
      fetchReport("skater/percentages", season),
      fetchReport("skater/summaryshooting", season),
      fetchReport("skater/goalsForAgainst", season),
      fetchReport("skater/scoringRates", season),
      fetchReport("skater/penalties", season),
    ]);
    if (percentages.size === 0) throw new Error(`NHL has no advanced stats for ${season}`);
    const reports = { percentages, shooting, goalsForAgainst, rates, penalties };

    const rows: Prisma.AdvancedStatsCreateManyInput[] = [];
    for (const [nhlId, row] of Array.from(skaters)) {
      const player = players.get(nhlId);
      if (!player) continue;
      rows.push({
        playerId: player.id,
        season,
        teamId: teamIdFor(row, player.currentTeamId),
        ...advancedRow(nhlId, reports, powerPlay.get(nhlId), penaltyKill.get(nhlId)),
      });
    }
    // Swap the whole season at once, so old rows can't linger
    await prisma.$transaction([
      prisma.advancedStats.deleteMany({ where: { season } }),
      prisma.advancedStats.createMany({ data: rows }),
    ]);
  }

  const average = leagueSavePct(goalies.values());
  const advanced = await fetchReport("goalie/advanced", season);
  await inBatches(Array.from(goalies.values()), async (g) => {
    const player = players.get(g.playerId);
    if (!player) return;
    const row = advanced.get(g.playerId);
    const locations =
      season >= FIRST_SHOT_LOCATION_SEASON
        ? // No page means no tracked shots; anything else keeps the last good numbers
          await shotLocations(g.playerId, season).catch(() => ({}))
        : {};
    await prisma.goalieStats.updateMany({
      where: { playerId: player.id, season },
      data: {
        qualityStarts: isNum(row?.qualityStart) ? row.qualityStart : null,
        qualityStartPct: optDec(row?.qualityStartsPct, 100),
        // Holds goals saved above the league AVERAGE (GSAA). The NHL doesn't
        // publish expected goals, so the site labels this column GSAA.
        goalsAboveExpected:
          average == null ? null : optDec(num(g.saves) - average * num(g.shotsAgainst), 1, 4),
        ...locations,
      },
    });
  });
}
