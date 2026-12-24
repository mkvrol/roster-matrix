// ──────────────────────────────────────────────
// Current-season stats sync, league-wide.
// Uses the NHL bulk stats feed (~40 requests for the whole league) instead of
// one request per player, so it finishes well inside the function time limit.
// ──────────────────────────────────────────────

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_START, toSeasonKey } from "@/lib/season";
import { syncAdvancedStats } from "./advanced-sync";
import { fetchNhl } from "./nhl-fetch";
import type { StatsSyncResult } from "./stats-sync";

const NHL_STATS_API = "https://api.nhle.com/stats/rest/en";
const PAGE_SIZE = 100;
const WRITE_CONCURRENCY = 10;

export type Row = Record<string, unknown> & { playerId: number };

export const num = (v: unknown): number => (typeof v === "number" ? v : 0);
export const optDec = (v: unknown, scale = 1, places = 2): Prisma.Decimal | null =>
  typeof v === "number" ? new Prisma.Decimal((v * scale).toFixed(places)) : null;

export function bulkStatsUrl(report: string, season: string, start: number): string {
  const params = new URLSearchParams({
    isAggregate: "false",
    isGame: "false",
    start: String(start),
    limit: String(PAGE_SIZE),
    // A stable sort is required, otherwise pages can repeat or skip players.
    sort: JSON.stringify([{ property: "playerId", direction: "ASC" }]),
    cayenneExp: `gameTypeId=2 and seasonId<=${season} and seasonId>=${season}`,
  });
  return `${NHL_STATS_API}/${report}?${params.toString().replace(/\+/g, "%20")}`;
}

export async function fetchPage(url: string): Promise<{ data: Row[]; total: number }> {
  const body = await fetchNhl<{ data?: Row[]; total?: number }>(url);
  if (!Array.isArray(body.data)) throw new Error(`Unexpected NHL stats response: ${url}`);
  return { data: body.data, total: body.total ?? body.data.length };
}

export async function fetchReport(report: string, season: string): Promise<Map<number, Row>> {
  const rows = new Map<number, Row>();
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, total } = await fetchPage(bulkStatsUrl(report, season, start));
    for (const row of data) rows.set(row.playerId, row);
    if (data.length === 0 || start + PAGE_SIZE >= total) return rows;
  }
}

export async function inBatches<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += WRITE_CONCURRENCY) {
    await Promise.all(items.slice(i, i + WRITE_CONCURRENCY).map(fn));
  }
}

/** Traded players come back as "MTL,DET"; the last one is their current team. */
export function lastTeam(teamAbbrevs: unknown): string | null {
  if (typeof teamAbbrevs !== "string") return null;
  return teamAbbrevs.split(",").pop()?.trim() || null;
}

export async function syncCurrentSeasonStats(): Promise<StatsSyncResult & { season: string }> {
  const season = toSeasonKey(CURRENT_SEASON_START);
  const skaters = await fetchReport("skater/summary", season);
  // July to September: the new league year has started but no games yet.
  return skaters.size > 0
    ? syncSeasonStats(season, skaters)
    : syncSeasonStats(toSeasonKey(CURRENT_SEASON_START - 1));
}

/** Basic and advanced numbers for one season, straight from the NHL's reports. */
export async function syncSeasonStats(
  season: string,
  loaded?: Map<number, Row>,
): Promise<StatsSyncResult & { season: string }> {
  const skaters = loaded ?? (await fetchReport("skater/summary", season));
  if (skaters.size === 0) throw new Error(`NHL has no skater stats for ${season}`);

  const [realtime, powerPlay, penaltyKill, goalies, players, teams] = await Promise.all([
    fetchReport("skater/realtime", season),
    fetchReport("skater/powerplay", season),
    fetchReport("skater/penaltykill", season),
    fetchReport("goalie/summary", season),
    prisma.player.findMany({ select: { id: true, nhlApiId: true, currentTeamId: true } }),
    prisma.team.findMany({ select: { id: true, abbreviation: true } }),
  ]);

  const playerByNhlId = new Map(players.map((p) => [p.nhlApiId, p]));
  const teamByAbbrev = new Map(teams.map((t) => [t.abbreviation, t.id]));
  const result: StatsSyncResult & { season: string } = {
    season,
    skaterStats: 0,
    goalieStats: 0,
    errors: 0,
    skipped: 0,
    details: [],
  };

  const teamIdFor = (row: Row, fallback: string | null) =>
    teamByAbbrev.get(lastTeam(row.teamAbbrevs) ?? "") ?? fallback;
  const fail = (row: Row, error: unknown) => {
    result.errors++;
    result.details.push(
      `${row.playerId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  };

  await inBatches(Array.from(skaters.values()), async (s) => {
    const player = playerByNhlId.get(s.playerId);
    if (!player) {
      result.skipped++;
      return;
    }
    const rt = realtime.get(s.playerId);
    const pp = powerPlay.get(s.playerId);
    const pk = penaltyKill.get(s.playerId);

    const goals = num(s.goals);
    const assists = num(s.assists);
    const ppGoals = num(s.ppGoals);
    const ppAssists = Math.max(0, num(s.ppPoints) - ppGoals);
    const shGoals = num(s.shGoals);
    const shAssists = Math.max(0, num(s.shPoints) - shGoals);
    const esGoals = Math.max(0, goals - ppGoals - shGoals);
    const esAssists = Math.max(0, assists - ppAssists - shAssists);

    const data = {
      teamId: teamIdFor(s, player.currentTeamId),
      gamesPlayed: num(s.gamesPlayed),
      goals,
      assists,
      points: num(s.points),
      plusMinus: num(s.plusMinus),
      pim: num(s.penaltyMinutes),
      toiPerGame: optDec(s.timeOnIcePerGame, 1 / 60),
      shots: num(s.shots),
      shootingPct: optDec(s.shootingPct, 100),
      hits: num(rt?.hits),
      blocks: num(rt?.blockedShots),
      takeaways: num(rt?.takeaways),
      giveaways: num(rt?.giveaways),
      faceoffPct: optDec(s.faceoffWinPct, 100),
      gameWinningGoals: num(s.gameWinningGoals),
      overtimeGoals: num(s.otGoals),
      powerPlayGoals: ppGoals,
      powerPlayAssists: ppAssists,
      powerPlayPoints: num(s.ppPoints),
      powerPlayToi: optDec(pp?.ppTimeOnIcePerGame, 1 / 60),
      shortHandedGoals: shGoals,
      shortHandedAssists: shAssists,
      shortHandedPoints: num(s.shPoints),
      shortHandedToi: optDec(pk?.shTimeOnIcePerGame, 1 / 60),
      evenStrengthGoals: esGoals,
      evenStrengthAssists: esAssists,
      evenStrengthPoints: esGoals + esAssists,
    };

    try {
      await prisma.seasonStats.upsert({
        where: { playerId_season: { playerId: player.id, season } },
        create: { playerId: player.id, season, ...data },
        update: data,
      });
      result.skaterStats++;
    } catch (error) {
      fail(s, error);
    }
  });

  await inBatches(Array.from(goalies.values()), async (g) => {
    const player = playerByNhlId.get(g.playerId);
    if (!player) {
      result.skipped++;
      return;
    }
    const data = {
      teamId: teamIdFor(g, player.currentTeamId),
      gamesPlayed: num(g.gamesPlayed),
      gamesStarted: num(g.gamesStarted),
      wins: num(g.wins),
      losses: num(g.losses),
      otLosses: num(g.otLosses),
      savePercentage: optDec(g.savePct, 1, 4),
      goalsAgainstAvg: optDec(g.goalsAgainstAverage, 1, 3),
      shotsAgainst: num(g.shotsAgainst),
      saves: num(g.saves),
      shutouts: num(g.shutouts),
    };
    try {
      await prisma.goalieStats.upsert({
        where: { playerId_season: { playerId: player.id, season } },
        create: { playerId: player.id, season, ...data },
        update: data,
      });
      result.goalieStats++;
    } catch (error) {
      fail(g, error);
    }
  });

  await syncAdvancedStats(season, skaters, powerPlay, penaltyKill, goalies, playerByNhlId, teamIdFor);

  console.log(
    `[Stats Sync] ${season}: ${result.skaterStats} skaters, ${result.goalieStats} goalies, ${result.skipped} not in DB, ${result.errors} errors`,
  );
  return result;
}
