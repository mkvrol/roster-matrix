import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  player: { findMany: vi.fn() },
  team: { findMany: vi.fn() },
  seasonStats: { upsert: vi.fn() },
  goalieStats: { upsert: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
// Its own tests cover it, and it would add 15 throttled requests here
vi.mock("../nhl-api/advanced-sync", () => ({ syncAdvancedStats: vi.fn(), FIRST_ADVANCED_SEASON: "20092010" }));

import { extractText, parseJSONReply } from "../ai";
import { bulkStatsUrl, lastTeam, syncCurrentSeasonStats } from "../nhl-api/current-season-sync";
import { pickContract } from "../value-batch";
import {
  CURRENT_SEASON_START, formatSeasonLabel, getCapCeiling, getSeasonStartYear, toSeasonKey,
} from "@/lib/season";

describe("season helpers", () => {
  it("rolls over on July 1", () => {
    expect(getSeasonStartYear(new Date("2026-06-30T12:00:00Z"))).toBe(2025);
    expect(getSeasonStartYear(new Date("2026-07-01T12:00:00Z"))).toBe(2026);
    expect(getSeasonStartYear(new Date("2027-01-15T12:00:00Z"))).toBe(2026);
  });
  it("labels both stored formats the same way", () => {
    expect(formatSeasonLabel("2026-27")).toBe("2026–2027");
    expect(formatSeasonLabel("20262027")).toBe("2026–2027");
    expect(toSeasonKey(2026)).toBe("20262027");
  });
  it("uses announced caps", () => {
    expect(getCapCeiling(2026)).toBe(104_000_000);
    expect(getCapCeiling(2028)).toBeGreaterThan(113_500_000);
  });
});

describe("AI replies", () => {
  it("skips thinking blocks", () => {
    expect(extractText([{ type: "thinking" }, { type: "text", text: "hi" }])).toBe("hi");
  });
  it("parses fenced, prefixed and array JSON", () => {
    expect(parseJSONReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJSONReply('Here you go: {"a":1}')).toEqual({ a: 1 });
    expect(parseJSONReply('[{"a":1}]')).toEqual([{ a: 1 }]);
  });
});

it("uses the contract covering the season, never an expired or future one", () => {
  const y = CURRENT_SEASON_START;
  const old = { startYear: y - 3, endYear: y };
  const now = { startYear: y - 1, endYear: y + 2 };
  const future = { startYear: y + 1, endYear: y + 5 };
  expect(pickContract([future, now, old])).toBe(now);
  expect(pickContract([future, old])).toBeUndefined();
  expect(pickContract([future, now, old], y - 2)).toBe(old);
});

describe("syncCurrentSeasonStats", () => {
  beforeEach(() => vi.clearAllMocks());
  it("pages through the league and writes canonical season rows", async () => {
    const TOTAL = 230;
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      const u = new URL(url);
      const start = Number(u.searchParams.get("start"));
      const goalie = url.includes("goalie/");
      const total = goalie ? 1 : TOTAL;
      const data = Array.from({ length: Math.min(100, total - start) }, (_, i) =>
        goalie
          ? { playerId: 9000, gamesPlayed: 14, savePct: 0.89504, goalsAgainstAverage: 2.88, saves: 307, shotsAgainst: 343, teamAbbrevs: "NYI" }
          : { playerId: start + i + 1, gamesPlayed: 37, goals: 18, assists: 16, points: 34, ppGoals: 3, ppPoints: 11, shGoals: 1, shPoints: 1, shots: 109, shootingPct: 0.165138, timeOnIcePerGame: 951.33, teamAbbrevs: "MTL,DET", hits: 44, blockedShots: 20 },
      );
      return { ok: true, json: async () => ({ data, total }) };
    });
    db.player.findMany.mockResolvedValue([
      ...Array.from({ length: TOTAL }, (_, i) => ({ id: `p${i + 1}`, nhlApiId: i + 1, currentTeamId: null })),
      { id: "g", nhlApiId: 9000, currentTeamId: null },
    ]);
    db.team.findMany.mockResolvedValue([{ id: "det", abbreviation: "DET" }]);

    const result = await syncCurrentSeasonStats();
    expect(result).toMatchObject({ skaterStats: TOTAL, goalieStats: 1, errors: 0, skipped: 0 });
    expect(urls.length).toBe(4 * 3 + 1);

    const season = toSeasonKey(CURRENT_SEASON_START);
    const call = db.seasonStats.upsert.mock.calls[0][0];
    expect(call.where.playerId_season.season).toBe(season);
    expect(call.update).toMatchObject({
      points: 34, powerPlayAssists: 8, evenStrengthGoals: 14, evenStrengthAssists: 8, hits: 44, blocks: 20, teamId: "det",
    });
    expect(call.update.shootingPct.toString()).toBe("16.51");
    expect(call.update.toiPerGame.toString()).toBe("15.86");
  });
  it("builds a URL the NHL feed accepts", () => {
    const url = bulkStatsUrl("skater/summary", "20262027", 0);
    expect(url).toContain("cayenneExp=gameTypeId%3D2%20and%20seasonId%3C%3D20262027%20and%20seasonId%3E%3D20262027");
    expect(lastTeam("MTL,DET")).toBe("DET");
  });
});
