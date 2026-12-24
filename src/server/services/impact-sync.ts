// ──────────────────────────────────────────────
// Impact Stats Sync — Calculates player win impact
// from NHL API game-by-game data
// ──────────────────────────────────────────────

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { seasonKeyStartYear } from "@/lib/season";
import { num } from "./nhl-api/current-season-sync";
import { fetchNhl } from "./nhl-api/nhl-fetch";

// ── Types ──

interface GameLogEntry {
  gameId: number;
  teamAbbrev: string;
  homeRoadFlag: "H" | "R";
  gameDate: string;
  goals: number;
  assists: number;
  points: number;
  plusMinus: number;
  powerPlayGoals: number;
  gameWinningGoals: number;
  otGoals: number;
  shots: number;
  pim: number;
  toi: string; // "MM:SS"
  opponentAbbrev: string;
}

interface GoalieGameLogEntry {
  gameId: number;
  teamAbbrev: string;
  homeRoadFlag: "H" | "R";
  gameDate: string;
  gamesStarted: number;
  decision: string; // "W", "L", "O"
  shotsAgainst: number;
  goalsAgainst: number;
  savePctg: number;
  shutouts: number;
  toi: string;
  opponentAbbrev: string;
}

interface TeamGameResult {
  gameId: number;
  won: boolean;
  otLoss: boolean;
}

export interface ImpactSyncResult {
  season: string;
  games: number;
  statsCreated: number;
}

// ── Helpers ──

function decOrNull(val: number | null | undefined, places = 2): Prisma.Decimal | null {
  if (val == null || isNaN(val)) return null;
  return new Prisma.Decimal(val.toFixed(places));
}

function parseToi(toi: string | undefined): number {
  if (!toi) return 0;
  const parts = toi.split(":");
  if (parts.length !== 2) return 0;
  return parseInt(parts[0], 10) + parseInt(parts[1], 10) / 60;
}

// ── Game Score calculation ──
// Dom Luszczyszyn's Game Score formula (simplified):
// G*0.75 + A1*0.7 + A2*0.55 + SOG*0.075 + BLK*0.05 + PD*0.15 - PIM*0.15 + FOW*0.01 - FOL*0.01
// We simplify since we don't have primary/secondary assist split from game logs:
function calculateGameScore(
  goals: number,
  assists: number,
  shots: number,
  pim: number,
): number {
  return goals * 0.75 + assists * 0.6 + shots * 0.075 - pim * 0.15;
}

// ── Clutch rating calculation ──
// Derived from GWG, OT goals, and high-impact production
// Calibrated: Elite clutch 80-100, Clutch performer 60-79, Average 40-59,
// Below average 20-39, Non-factor 0-19
function calculateClutchRating(
  gameWinningGoals: number,
  overtimeGoals: number,
  highImpactGames: number,
  gp: number,
): number {
  if (gp === 0) return 0;
  // Normalize to per-82 game pace
  const gwgPer82 = (gameWinningGoals / gp) * 82;
  const otgPer82 = (overtimeGoals / gp) * 82;
  const hiPer82 = (highImpactGames / gp) * 82;

  // GWG: league avg ~4-5/season, elite ~8-10+
  const gwgScore = Math.min(100, (gwgPer82 / 7) * 100);
  // OT goals: rare, high value — 2-3/season is elite
  const otgScore = Math.min(100, otgPer82 * 35);
  // High-impact games (3+ pts or GWG) — 12+/season is elite
  const hiScore = Math.min(100, (hiPer82 / 12) * 100);
  // Base contribution for playing — rewards durability/availability
  const baseContribution = Math.min(15, (gp / 82) * 15);

  return Math.min(100, Math.round(
    gwgScore * 0.35 + otgScore * 0.20 + hiScore * 0.30 + baseContribution,
  ));
}

// ── Process a single skater ──
export function processSkaterGameLog(
  games: GameLogEntry[],
  teamGames: TeamGameResult[],
) {
  if (games.length === 0) return null;

  const playerGameIds = new Set(games.map((g) => g.gameId));
  const teamGameMap = new Map(teamGames.map((g) => [g.gameId, g]));

  // Games the player was in
  let winsWithPlayer = 0;
  let gamesWithPlayer = 0;
  let winsWhenScoring = 0;
  let gamesWhenScoring = 0;
  let winsWhenGettingPoint = 0;
  let gamesWhenGettingPoint = 0;
  let winsWhenMultiPoint = 0;
  let gamesWhenMultiPoint = 0;
  let pointsInWins = 0;
  let goalsInWins = 0;
  let winsCount = 0;
  let highImpactGames = 0;
  let totalGameScore = 0;
  let totalGWG = 0;
  let totalOTG = 0;
  let totalToiMinutes = 0;
  let totalGoals = 0;

  for (const game of games) {
    const teamResult = teamGameMap.get(game.gameId);
    if (!teamResult) continue;

    gamesWithPlayer++;
    const toiMin = parseToi(game.toi);
    totalToiMinutes += toiMin;
    totalGoals += game.goals;

    if (teamResult.won) {
      winsWithPlayer++;
      winsCount++;
      pointsInWins += game.points;
      goalsInWins += game.goals;
    }

    if (game.goals > 0) {
      gamesWhenScoring++;
      if (teamResult.won) winsWhenScoring++;
    }

    if (game.points > 0) {
      gamesWhenGettingPoint++;
      if (teamResult.won) winsWhenGettingPoint++;
    }

    if (game.points >= 2) {
      gamesWhenMultiPoint++;
      if (teamResult.won) winsWhenMultiPoint++;
    }

    // High impact: 3+ points or GWG
    if (game.points >= 3 || game.gameWinningGoals > 0) {
      highImpactGames++;
    }

    totalGWG += game.gameWinningGoals;
    totalOTG += game.otGoals;

    totalGameScore += calculateGameScore(
      game.goals,
      game.assists,
      game.shots,
      game.pim,
    );
  }

  // Games the player was NOT in
  let winsWithout = 0;
  let gamesWithout = 0;
  for (const entry of Array.from(teamGameMap.entries())) {
    if (!playerGameIds.has(entry[0])) {
      gamesWithout++;
      if (entry[1].won) winsWithout++;
    }
  }

  const winPctWith = gamesWithPlayer > 0 ? winsWithPlayer / gamesWithPlayer : 0;
  const winPctWithout = gamesWithout > 0 ? winsWithout / gamesWithout : 0;
  const lossesWithPlayer = gamesWithPlayer - winsWithPlayer;
  const otlWithPlayer = games.filter((g) => {
    const r = teamGameMap.get(g.gameId);
    return r && !r.won && r.otLoss;
  }).length;
  const lossesWithout = gamesWithout - winsWithout;
  const otlWithout = teamGames.filter(
    (g) => !playerGameIds.has(g.gameId) && !g.won && g.otLoss,
  ).length;

  const avgGameScore = gamesWithPlayer > 0 ? totalGameScore / gamesWithPlayer : 0;
  const clutchRating = calculateClutchRating(totalGWG, totalOTG, highImpactGames, gamesWithPlayer);

  return {
    teamWinPctWithPlayer: winPctWith,
    teamWinPctWithout: winPctWithout,
    winPctDifferential: winPctWith - winPctWithout,
    teamWinPctWhenScoring: gamesWhenScoring > 0 ? winsWhenScoring / gamesWhenScoring : null,
    teamWinPctWhenGettingPoint: gamesWhenGettingPoint > 0 ? winsWhenGettingPoint / gamesWhenGettingPoint : null,
    teamWinPctWhenMultiPoint: gamesWhenMultiPoint > 0 ? winsWhenMultiPoint / gamesWhenMultiPoint : null,
    teamRecordWithPlayer: `${winsWithPlayer}-${lossesWithPlayer - otlWithPlayer}-${otlWithPlayer}`,
    teamRecordWithout: `${winsWithout}-${lossesWithout - otlWithout}-${otlWithout}`,
    pointsPerGameInWins: winsCount > 0 ? pointsInWins / winsCount : null,
    goalsPerGameInWins: winsCount > 0 ? goalsInWins / winsCount : null,
    gameScore: avgGameScore,
    highImpactGames,
    clutchRating,
    onIceGoalsForPer60: null as number | null,
    onIceGoalsAgainstPer60: null as number | null,
    onIceShootingPct: null as number | null,
    onIceSavePct: null as number | null,
    pdo: null as number | null,
  };
}

// ── Process a single goalie ──
export function processGoalieGameLog(
  games: GoalieGameLogEntry[],
  teamGames: TeamGameResult[],
) {
  if (games.length === 0) return null;

  const playerGameIds = new Set(games.map((g) => g.gameId));
  const teamGameMap = new Map(teamGames.map((g) => [g.gameId, g]));

  let winsWithGoalie = 0;
  let gamesWithGoalie = 0;
  let winsWithout = 0;
  let gamesWithout = 0;
  let shutoutGames = 0;

  for (const game of games) {
    if (game.gamesStarted === 0) continue;
    const teamResult = teamGameMap.get(game.gameId);
    if (!teamResult) continue;
    gamesWithGoalie++;
    if (teamResult.won) winsWithGoalie++;
    if (game.goalsAgainst === 0) shutoutGames++;
  }

  for (const entry of Array.from(teamGameMap.entries())) {
    if (!playerGameIds.has(entry[0])) {
      gamesWithout++;
      if (entry[1].won) winsWithout++;
    }
  }

  const winPctWith = gamesWithGoalie > 0 ? winsWithGoalie / gamesWithGoalie : 0;
  const winPctWithout = gamesWithout > 0 ? winsWithout / gamesWithout : 0;
  const lossesWithGoalie = gamesWithGoalie - winsWithGoalie;
  const otlWithGoalie = games.filter((g) => {
    if (g.gamesStarted === 0) return false;
    const r = teamGameMap.get(g.gameId);
    return r && !r.won && r.otLoss;
  }).length;
  const lossesWithout = gamesWithout - winsWithout;
  const otlWithout = teamGames.filter(
    (g) => !playerGameIds.has(g.gameId) && !g.won && g.otLoss,
  ).length;

  // Clutch for goalies = shutouts + low-GA performance
  const clutchRating = gamesWithGoalie > 0
    ? Math.min(100, Math.round((shutoutGames / gamesWithGoalie) * 300 + (winPctWith * 30)))
    : 0;

  return {
    teamWinPctWithPlayer: winPctWith,
    teamWinPctWithout: winPctWithout,
    winPctDifferential: winPctWith - winPctWithout,
    teamWinPctWhenScoring: null,
    teamWinPctWhenGettingPoint: null,
    teamWinPctWhenMultiPoint: null,
    teamRecordWithPlayer: `${winsWithGoalie}-${lossesWithGoalie - otlWithGoalie}-${otlWithGoalie}`,
    teamRecordWithout: `${winsWithout}-${lossesWithout - otlWithout}-${otlWithout}`,
    pointsPerGameInWins: null,
    goalsPerGameInWins: null,
    gameScore: null as number | null,
    highImpactGames: shutoutGames,
    clutchRating,
    onIceGoalsForPer60: null as number | null,
    onIceGoalsAgainstPer60: null as number | null,
    onIceShootingPct: null as number | null,
    onIceSavePct: null as number | null,
    pdo: null as number | null,
  };
}

// ── Bulk game results ──

type GameRow = Record<string, unknown> & { gameId: number; playerId: number };

const STATS_API = "https://api.nhle.com/stats/rest/en";
const PAGE_SIZE = 100;
const WINDOW_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Two-week date windows. The NHL never returns more than 10,000 rows per query. */
export function dateWindows(season: string, now = Date.now()): [string, string][] {
  const year = seasonKeyStartYear(season);
  const last = Math.min(now, Date.UTC(year + 1, 5, 30));
  const windows: [string, string][] = [];
  for (let from = Date.UTC(year, 8, 15); from <= last; from += WINDOW_DAYS * DAY_MS) {
    windows.push([isoDay(from), isoDay(from + (WINDOW_DAYS - 1) * DAY_MS)]);
  }
  return windows;
}

async function gameRows(report: string, season: string, idField: string): Promise<GameRow[]> {
  const rows: GameRow[] = [];
  for (const [from, to] of dateWindows(season)) {
    for (let start = 0; ; start += PAGE_SIZE) {
      const params = new URLSearchParams({
        isAggregate: "false",
        isGame: "true",
        start: String(start),
        limit: String(PAGE_SIZE),
        sort: JSON.stringify([
          { property: "gameId", direction: "ASC" },
          { property: idField, direction: "ASC" },
        ]),
        cayenneExp: `gameDate<="${to} 23:59:59" and gameDate>="${from}" and gameTypeId=2`,
      });
      const body = await fetchNhl<{ data?: GameRow[]; total?: number }>(
        `${STATS_API}/${report}?${params.toString().replace(/\+/g, "%20")}`,
      );
      if (!Array.isArray(body.data)) throw new Error(`Unexpected NHL game rows: ${report}`);
      rows.push(...body.data);
      if (body.data.length === 0 || start + PAGE_SIZE >= (body.total ?? 0)) break;
    }
  }
  return rows;
}

function groupBy<T>(rows: T[], key: (row: T) => string | number): Map<string | number, T[]> {
  const groups = new Map<string | number, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

const text = (v: unknown) => (typeof v === "string" ? v : "");
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** Win impact for one season, worked out from every game the NHL has recorded. */
export async function syncImpactStats(season: string): Promise<ImpactSyncResult> {
  const teams = await gameRows("team/summary", season, "teamId");
  const goalies = await gameRows("goalie/summary", season, "playerId");
  const skaters = await gameRows("skater/summary", season, "playerId");
  if (teams.length === 0) return { season, games: 0, statsCreated: 0 };

  // A team row has no abbreviation, but its opponent's row names it
  const results = new Map<string, TeamGameResult[]>();
  for (const pair of Array.from(groupBy(teams, (t) => t.gameId).values())) {
    if (pair.length !== 2) continue;
    pair.forEach((row, i) => {
      const abbrev = text(pair[1 - i].opponentTeamAbbrev);
      const list = results.get(abbrev) ?? [];
      list.push({ gameId: row.gameId, won: num(row.wins) > 0, otLoss: num(row.otLosses) > 0 });
      results.set(abbrev, list);
    });
  }

  const known = await prisma.player.findMany({ select: { id: true, nhlApiId: true } });
  const playerByNhlId = new Map(known.map((p) => [p.nhlApiId, p.id]));
  const data: Prisma.PlayerImpactStatsCreateManyInput[] = [];

  const add = (nhlId: number, games: GameRow[], goalie: boolean) => {
    const playerId = playerByNhlId.get(nhlId);
    if (!playerId) return;
    // With and without only makes sense on one team: use his latest
    const team = text(games[games.length - 1].teamAbbrev);
    const own = games.filter((g) => g.teamAbbrev === team);
    const base = (g: GameRow) => ({
      gameId: g.gameId,
      teamAbbrev: team,
      homeRoadFlag: (g.homeRoad === "H" ? "H" : "R") as "H" | "R",
      gameDate: text(g.gameDate),
      opponentAbbrev: text(g.opponentTeamAbbrev),
    });
    const teamGames = results.get(team) ?? [];
    const impact = goalie
      ? processGoalieGameLog(
          own.map((g) => ({
            ...base(g),
            gamesStarted: num(g.gamesStarted),
            decision: num(g.wins) ? "W" : num(g.otLosses) ? "O" : num(g.losses) ? "L" : "",
            shotsAgainst: num(g.shotsAgainst),
            goalsAgainst: num(g.goalsAgainst),
            savePctg: num(g.savePct),
            shutouts: num(g.shutouts),
            toi: clock(num(g.timeOnIce)),
          })),
          teamGames,
        )
      : processSkaterGameLog(
          own.map((g) => ({
            ...base(g),
            goals: num(g.goals),
            assists: num(g.assists),
            points: num(g.points),
            plusMinus: num(g.plusMinus),
            powerPlayGoals: num(g.ppGoals),
            gameWinningGoals: num(g.gameWinningGoals),
            otGoals: num(g.otGoals),
            shots: num(g.shots),
            pim: num(g.penaltyMinutes),
            toi: clock(num(g.timeOnIcePerGame)),
          })),
          teamGames,
        );
    if (!impact) return;
    // Never missed a game: there is no "without him" record to compare with
    const missedNone = impact.teamRecordWithout === "0-0-0";
    data.push({
      playerId,
      season,
      teamWinPctWithPlayer: decOrNull(impact.teamWinPctWithPlayer, 3),
      teamWinPctWithout: missedNone ? null : decOrNull(impact.teamWinPctWithout, 3),
      winPctDifferential: missedNone ? null : decOrNull(impact.winPctDifferential, 3),
      teamWinPctWhenScoring: decOrNull(impact.teamWinPctWhenScoring, 3),
      teamWinPctWhenGettingPoint: decOrNull(impact.teamWinPctWhenGettingPoint, 3),
      teamWinPctWhenMultiPoint: decOrNull(impact.teamWinPctWhenMultiPoint, 3),
      teamRecordWithPlayer: impact.teamRecordWithPlayer,
      teamRecordWithout: impact.teamRecordWithout,
      pointsPerGameInWins: decOrNull(impact.pointsPerGameInWins, 3),
      goalsPerGameInWins: decOrNull(impact.goalsPerGameInWins, 3),
      gameScore: decOrNull(impact.gameScore),
      highImpactGames: impact.highImpactGames,
      clutchRating: decOrNull(impact.clutchRating),
    });
  };
  groupBy(skaters, (g) => g.playerId).forEach((games, id) => add(Number(id), games, false));
  groupBy(goalies, (g) => g.playerId).forEach((games, id) => add(Number(id), games, true));

  await prisma.$transaction([
    prisma.playerImpactStats.deleteMany({ where: { season } }),
    prisma.playerImpactStats.createMany({ data }),
  ]);
  return { season, games: teams.length / 2, statsCreated: data.length };
}
