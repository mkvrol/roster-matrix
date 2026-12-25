import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { buildTeamCap } from "../cap";
import { assertHealthy, deadCap, injuryType } from "../contract-sync";
import {
  currentContract, entryLevelLastSeason, futureContract, parseOther, pastContract, protection,
  type CsvRow, type OtherSource,
} from "../contracts/contract-rules";
import { fullSeasonPace, teamGamesSoFar } from "@/lib/season";
import { parseCsv } from "../contracts/csv";
import { dateWindows } from "../impact-sync";
import { advancedRow, leagueSavePct } from "../nhl-api/advanced-sync";
import { isRealTransaction } from "../remove-made-up-data";
import { pickSeason } from "../value-batch";
import { isRefreshDue, nextHistorySeason } from "../sync-jobs";

const YEAR = 2026;
const adult = { birthDate: new Date("1995-01-01"), gamesBySeason: new Map<number, number>() };
const label = (y: number) => `${y}-${String(y + 1).slice(2)}`;

/** A main-set row paid `aav` from `paidSince` on. */
function row(aav: number, paidSince: number, extra: Partial<CsvRow> = {}): CsvRow {
  const pay: Record<string, unknown> = {};
  for (let y = paidSince - 1; y <= YEAR; y++) {
    pay[label(y)] = { aav_usd: y < paidSince ? 1 : aav, total_salary_usd: aav };
  }
  return {
    aav_usd: String(aav), current_team: "BOS", signing_status: "UFA",
    yearly_compensation_json: JSON.stringify(pay), ...extra,
  } as CsvRow;
}
const other = (start: number, term: number, last: number, tiers: string): OtherSource => ({
  start, term, lastSeason: last, amount: null, tiers,
});

it("reads quoted CSV fields", () => {
  expect(parseCsv('a,b\n"x, ""y""","line\n2"\n')).toEqual([{ a: 'x, "y"', b: "line\n2" }]);
});

describe("contract end years", () => {
  const end = (r: CsvRow, others: OtherSource[] = []) => currentContract(r, others, YEAR, adult)?.endYear;

  it("counts from the season the money starts, not the signing year", () => {
    // McAvoy: eight years signed in 2021, starting in 2022-23
    expect(end(row(9_500_000, 2022, { start_season: "2021-22", term_years: "8", end_season: "2028-29" }))).toBe(2030);
  });
  it("does not trust an archive that only lists six seasons", () => {
    // Slavin: eight years from 2025-26, the archive stops at 2029-30
    const r = row(6_396_074, 2025, { start_season: "2024-25", term_years: "8", end_season: "2031-32" });
    expect(end(r, [other(2025, 5, 2029, "E")])).toBe(2033);
  });
  it("uses the other source when only its dates fit the pay", () => {
    // Dobes: two years from 2025-26, while the main set shows his next deal
    const r = row(965_000, 2025, { start_season: "2026-27", term_years: "3", end_season: "2028-29", signing_status: "RFA" });
    expect(end(r, [other(2025, 2, 2026, "D")])).toBe(2027);
  });
  it("gives no answer rather than a guess", () => {
    expect(currentContract(row(2_000_000, 2026), [], YEAR, adult)).toBeNull();
  });
  it("slides entry-level deals for teenagers who barely play", () => {
    const born2006 = new Date("2006-01-28");
    const info = { birthDate: born2006, signedDate: "2024-07-01", gamesBySeason: new Map([[2025, 70]]) };
    expect(entryLevelLastSeason(2024, info, YEAR)).toBe(2027);
    expect(entryLevelLastSeason(2024, { ...info, gamesBySeason: new Map([[2024, 60]]) }, YEAR)).toBe(2026);
  });
});

it("reads future, past and tryout deals", () => {
  const f = futureContract({ future_extension_summary: "6y $7,200,000 (2027-28..2032-33)", current_team: "ANA" }, YEAR);
  expect(f).toMatchObject({ aav: 7_200_000, startYear: 2027, endYear: 2033 });
  expect(futureContract({ future_extension_summary: "" }, YEAR)).toBeNull();
  expect(pastContract(row(1_000_000, 2020, { start_season: "2020-21", observed_end_season: "2021-22" }), YEAR)).toMatchObject({ endYear: 2022 });
  expect(parseOther({ start_season: "2026-27", end_season: "2026-27", contract_type: "PTO" })).toBeNull();
});

it("describes only the protection in force that season", () => {
  const clauses = [
    { kind: "NMC", from: 2022, to: 2025, listSize: null },
    { kind: "M-NTC", from: 2026, to: 2027, listSize: 10 },
  ];
  expect(protection(clauses, 2026)).toEqual({ hasNMC: false, hasNTC: true, details: "Modified no-trade clause (10-team list)" });
  expect(protection([], 2026).details).toBeNull();
});

it("rejects a feed that is mostly empty", () => {
  expect(() => assertHealthy([{ current_team: "BOS", aav_usd: "1" }])).toThrow(/incomplete/);
});

it("maps injury statuses", () => {
  expect(["Day-To-Day", "Injured Reserve", "Out", "IR-LT"].map(injuryType)).toEqual(["DAY_TO_DAY", "IR", "OUT", "LTIR"]);
});

describe("team cap", () => {
  const player = (nhlApiId: number, capHit: number, onRoster = true) => ({
    playerId: String(nhlApiId), nhlApiId, name: "P", position: "C", capHit, endYear: 2028, onRoster,
  });
  const charges = deadCap(
    [
      { team: "BOS", penalty_type: "retained_salary", player_name: "A Traded", current_season: "2026-27", current_season_cap_hit_usd: "1000000" },
      { team: "BOS", penalty_type: "buyout", player_name: "B Gone", current_season: "2026-27", current_season_cap_hit_usd: "500000" },
    ],
    [
      { team: "BOS", kind: "retained", player_name: "A Traded", player_id: "1", season: "2026-27", cap_hit_usd: "1000000" },
      { team: "UTA", kind: "retained", player_name: "C Old", player_id: "3", season: "2026-27", cap_hit_usd: "650000" },
      { team: "VAN", kind: "buyout", player_name: "C Old", player_id: "3", season: "2026-27", cap_hit_usd: "4766667" },
    ],
    "2026-27",
  );
  it("lists each charge once", () => expect(charges).toHaveLength(4));
  it("takes retained salary off the new team and charges the old one", () => {
    expect(buildTeamCap([player(1, 5_000_000)], charges, "TOR", 1_225_000).totalCapHit).toBe(4_000_000);
    expect(buildTeamCap([], charges, "BOS", 1_225_000).totalCapHit).toBe(1_500_000);
  });
  it("keeps a bought-out player's new deal whole", () => {
    expect(buildTeamCap([player(3, 3_000_000)], charges, "TOR", 1_225_000).totalCapHit).toBe(3_000_000);
  });
  it("counts only the buried part of a minor-league deal", () => {
    expect(buildTeamCap([player(9, 2_225_000, false), player(8, 900_000, false)], [], "TOR", 1_225_000).totalCapHit).toBe(1_000_000);
  });
});

it("keeps a missing advanced stat empty instead of inventing one", () => {
  const empty = new Map();
  const reports = { percentages: new Map([[1, { playerId: 1, satPercentage: 0.48, zoneStartPct5v5: 0.492, satRelative: -0.067 }]]), shooting: empty, goalsForAgainst: empty, rates: empty, penalties: empty };
  const r = advancedRow(1, reports);
  expect([Number(r.corsiForPct), Number(r.relCorsiForPct), Number(r.defensiveZoneStartPct)]).toEqual([48, -6.7, 50.8]);
  expect([r.goalsForPct, r.pdo, r.penaltyDifferential]).toEqual([null, null, null]);
  expect(leagueSavePct([{ playerId: 1, saves: 90, shotsAgainst: 100 }, { playerId: 2, saves: 0, shotsAgainst: 0 }])).toBe(0.9);
});

it("tells reported moves from invented ones", () => {
  expect(isRealTransaction({ sourceSlug: "x" })).toBe(true);
  expect(isRealTransaction({ signing: 8478402 })).toBe(true);
  expect(isRealTransaction([{ fromTeamId: "a", toTeamId: "b" }])).toBe(true);
  expect(isRealTransaction([])).toBe(false);
  expect(isRealTransaction([{ name: "X", direction: "in" }])).toBe(false);
});

it("reloads past seasons newest first, then stops", () => {
  expect(nextHistorySeason(new Set(), 2026)).toBe("20252026");
  expect(nextHistorySeason(new Set(["20252026"]), 2026)).toBe("20242025");
  expect(nextHistorySeason(new Set(Array.from({ length: 17 }, (_, i) => `${2009 + i}${2010 + i}`)), 2026)).toBeNull();
  const run = (season: string | null) => ({ status: "completed", startedAt: new Date(0), completedAt: new Date(0), result: { version: 1, season } });
  expect(isRefreshDue([run("20252026")], 0, Date.now(), 1)).toBe(true);
  expect(isRefreshDue([run(null)], 0, Date.now(), 1)).toBe(false);
});

it("asks for games in windows that stay under the NHL's row limit", () => {
  const w = dateWindows("20262027", Date.UTC(2026, 9, 14));
  expect(w).toEqual([["2026-09-15", "2026-09-28"], ["2026-09-29", "2026-10-12"], ["2026-10-13", "2026-10-26"]]);
});

it("scores nobody on a handful of games, and never mixes seasons", () => {
  const line = (season: string, gamesPlayed: number) => ({ season, gamesPlayed });
  const player = {
    seasonStats: [line("20262027", 1), line("20252026", 70)],
    goalieStats: [],
    advancedStats: [{ season: "20262027" }, { season: "20252026" }],
    impactStats: [{ season: "20262027" }],
  };
  expect(pickSeason(player, false, "20262027")).toEqual({
    season: "20252026", stats: line("20252026", 70), goalie: undefined, advanced: { season: "20252026" }, impact: undefined,
  });
  expect(pickSeason({ ...player, seasonStats: [line("20262027", 1)] }, false, "20262027")).toBeNull();
});

it("measures a season in progress against the games played so far", () => {
  expect(teamGamesSoFar(new Date("2026-12-24T12:00:00Z"))).toBe(35);
  expect(teamGamesSoFar(new Date("2027-04-20T12:00:00Z"))).toBe(82);
  expect(teamGamesSoFar(new Date("2026-08-01T12:00:00Z"))).toBe(82);
  expect(Math.round(fullSeasonPace(31, new Date("2026-12-24T12:00:00Z")))).toBe(73);
});
