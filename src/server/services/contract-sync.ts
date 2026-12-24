// ──────────────────────────────────────────────
// Contract Sync — contracts, dead cap, injuries, signings and draft picks from
// two public-domain (CC0) datasets that are rebuilt daily. Everything is
// replaced in one transaction after it passes sanity checks, so a bad or
// missing download keeps the last good data.
// ──────────────────────────────────────────────

import { Prisma, type ContractStatus, type InjuryType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_END, CURRENT_SEASON_START, toShortLabel } from "@/lib/season";
import { parseCsv } from "./contracts/csv";
import {
  currentContract, futureContract, parseOther, pastContract, protection, seasonStart, toInt,
  type Clause, type CsvRow, type OtherSource, type ResolvedContract,
} from "./contracts/contract-rules";

const MAIN = "https://raw.githubusercontent.com/HockeySkytte/nhl_contracts/main/data";
const CHECK = "https://github.com/ehlersio/nhl-contracts/releases/download/contracts";
export const CONTRACT_SOURCE = "nhlpa";
const CHUNK = 1000;
const SIGNING_LOOKBACK_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DeadCapCharge {
  team: string;
  kind: "retained" | "buyout" | "bonus";
  name: string;
  /** NHL id of a player whose salary is partly retained. */
  playerNhlId: number | null;
  amount: number;
}

/** A future pick changing hands, by team abbreviation. */
export interface PickMove {
  from: string;
  to: string;
  year: number;
  round: number;
  conditional: boolean;
}

async function download(url: string): Promise<CsvRow[]> {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`Contract data: ${response.status} for ${url}`);
  return parseCsv(await response.text());
}

function groupById(rows: CsvRow[]): Map<number, CsvRow[]> {
  const groups = new Map<number, CsvRow[]>();
  for (const row of rows) {
    const id = toInt(row.player_id);
    if (id == null) continue;
    const list = groups.get(id);
    if (list) list.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}

/** Refuse a feed that is obviously broken rather than wipe good data with it. */
export function assertHealthy(active: CsvRow[]): void {
  const priced = active.filter((r) => toInt(r.aav_usd) != null).length;
  const teams = new Set(active.map((r) => r.current_team)).size;
  if (active.length < 650 || teams < 32 || priced < active.length * 0.9) {
    throw new Error(
      `Contract data looks incomplete: ${active.length} players, ${teams} teams, ${priced} with a cap hit`,
    );
  }
}

const plain = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/-/g, " ").trim();

/** Retained salary, buyouts and bonus overages for this season, one entry each. */
export function deadCap(
  main: CsvRow[],
  check: CsvRow[],
  season: string,
  active: CsvRow[] = [],
): DeadCapCharge[] {
  const idByName = new Map(active.map((r) => [plain(r.player_name), toInt(r.player_id)]));
  const charges = new Map<string, DeadCapCharge>();
  for (const row of check) {
    const amount = toInt(row.cap_hit_usd);
    if (row.season !== season || !amount) continue;
    const kind = row.kind === "buyout" ? "buyout" : "retained";
    charges.set(`${row.team}|${plain(row.player_name)}|${kind}`, {
      team: row.team, kind, name: row.player_name, playerNhlId: toInt(row.player_id), amount,
    });
  }
  const kinds: Record<string, DeadCapCharge["kind"]> = {
    retained_salary: "retained", retained_buyout: "retained", buyout: "buyout", bonus_overage: "bonus",
  };
  for (const row of main) {
    const amount = toInt(row.current_season_cap_hit_usd);
    const kind = kinds[row.penalty_type];
    if (row.current_season !== season || !amount || !kind) continue;
    const key = `${row.team}|${plain(row.player_name)}|${kind}`;
    charges.set(key, {
      team: row.team, kind, name: row.player_name,
      playerNhlId: charges.get(key)?.playerNhlId ?? idByName.get(plain(row.player_name)) ?? null,
      amount,
    });
  }
  return Array.from(charges.values());
}

function statusOf(c: ResolvedContract): ContractStatus {
  if (c.startYear > CURRENT_SEASON_START) return "FUTURE";
  return c.endYear < CURRENT_SEASON_END ? "EXPIRED" : "ACTIVE";
}

export function injuryType(status: string): InjuryType {
  if (/day/i.test(status)) return "DAY_TO_DAY";
  if (/lt/i.test(status)) return "LTIR";
  if (/reserve/i.test(status)) return "IR";
  return "OUT";
}

const parseDate = (v: string | undefined): Date | null => {
  if (!v) return null;
  const d = new Date(v.length === 10 ? `${v}T12:00:00Z` : v.replace(/^(.{16})Z$/, "$1:00Z"));
  return Number.isNaN(d.getTime()) ? null : d;
};
const money = (n: number) => `$${(n / 1_000_000).toFixed(n % 100_000 === 0 ? 1 : 2)}M`;

export async function syncContracts() {
  const [active, history, penalties, injuries, trades, checkContracts, checkClauses, checkDead] =
    await Promise.all([
      download(`${MAIN}/all_contracts.csv`),
      download(`${MAIN}/historical_contracts_2010_2027.csv`),
      download(`${MAIN}/all_cap_penalties.csv`),
      download(`${MAIN}/current_injuries.csv`),
      download(`${MAIN}/trade_assets_2015_2027.csv`),
      download(`${CHECK}/contracts.csv`),
      download(`${CHECK}/clauses.csv`),
      download(`${CHECK}/dead_cap.csv`),
    ]);
  assertHealthy(active);

  const [players, teams] = await Promise.all([
    prisma.player.findMany({
      select: {
        id: true, nhlApiId: true, fullName: true, birthDate: true, currentTeamId: true,
        seasonStats: { select: { season: true, gamesPlayed: true } },
      },
    }),
    prisma.team.findMany({ select: { id: true, abbreviation: true } }),
  ]);
  const teamId = new Map(teams.map((t) => [t.abbreviation, t.id]));
  const playerByNhlId = new Map(players.map((p) => [p.nhlApiId, p]));

  const activeById = groupById(active);
  const historyById = groupById(history);
  const othersById = groupById(checkContracts);
  const clausesByContract = new Map<string, Clause[]>();
  for (const row of checkClauses) {
    const list = clausesByContract.get(row.contract_key) ?? [];
    list.push({
      kind: row.kind, from: seasonStart(row.season_from), to: seasonStart(row.season_to),
      listSize: toInt(row.list_size),
    });
    clausesByContract.set(row.contract_key, list);
  }

  const rows: Prisma.ContractCreateManyInput[] = [];
  const unresolved: string[] = [];
  let withCurrent = 0;

  for (const player of players) {
    const listed = activeById.get(player.nhlApiId)?.[0];
    const past = historyById.get(player.nhlApiId) ?? [];
    const row = listed ?? past.find((r) => r.is_active_2026_27 === "True");
    const reports = othersById.get(player.nhlApiId) ?? [];
    const others = reports.map(parseOther).filter((o): o is OtherSource => o != null);

    const deals: ResolvedContract[] = [];
    const now = row
      ? currentContract(row, others, CURRENT_SEASON_START, {
          birthDate: player.birthDate,
          gamesBySeason: new Map(
            player.seasonStats.map((s) => [Number(s.season.slice(0, 4)), s.gamesPlayed]),
          ),
        })
      : null;
    if (now) {
      deals.push(now);
      withCurrent++;
      const next = listed ? futureContract(listed, CURRENT_SEASON_START) : null;
      if (next && next.startYear >= now.endYear) deals.push(next);
    } else if (listed) unresolved.push(player.fullName);
    for (const r of past) {
      const deal = pastContract(r, CURRENT_SEASON_START);
      if (deal && (!now || deal.endYear <= now.startYear)) deals.push(deal);
    }

    for (const deal of deals) {
      const contractTeam =
        deal === now ? (player.currentTeamId ?? teamId.get(deal.team)) : teamId.get(deal.team);
      // Clubs that no longer exist aren't in our team table
      if (!contractTeam) continue;
      const years = deal.endYear - deal.startYear;
      const clauses = reports
        .filter((r) => {
          const o = parseOther(r);
          return o != null && o.start < deal.endYear && o.lastSeason >= deal.startYear;
        })
        .flatMap((r) => clausesByContract.get(r.contract_key) ?? []);
      const season = Math.min(Math.max(CURRENT_SEASON_START, deal.startYear), deal.endYear - 1);
      const protectedBy = protection(clauses, season);
      const signed = parseDate(deal.signedDate ?? undefined) ?? new Date(Date.UTC(deal.startYear, 8, 15));
      rows.push({
        playerId: player.id,
        teamId: contractTeam,
        startYear: deal.startYear,
        endYear: deal.endYear,
        totalYears: years,
        aav: new Prisma.Decimal(deal.aav),
        totalValue: new Prisma.Decimal(deal.aav * years),
        capHitByYear: Object.fromEntries(
          Array.from({ length: years }, (_, i) => [toShortLabel(deal.startYear + i), deal.aav]),
        ),
        signingAge: player.birthDate
          ? Math.floor((signed.getTime() - player.birthDate.getTime()) / (365.25 * DAY_MS))
          : null,
        hasNTC: protectedBy.hasNTC,
        hasNMC: protectedBy.hasNMC,
        tradeProtectionDetails: protectedBy.details,
        signingType: deal.signingType,
        status: statusOf(deal),
        source: CONTRACT_SOURCE,
      });
    }
  }
  if (withCurrent < 600) throw new Error(`Only ${withCurrent} players matched a current contract`);

  const injuryRows: Prisma.InjuryCreateManyInput[] = [];
  for (const row of injuries) {
    const player = playerByNhlId.get(toInt(row.player_id) ?? 0);
    const team = player?.currentTeamId ?? teamId.get(row.team);
    if (!player || !team) continue;
    const side = /^(left|right)$/i.test(row.injury_side) ? `${row.injury_side} ` : "";
    injuryRows.push({
      playerId: player.id,
      teamId: team,
      type: injuryType(row.injury_status),
      description: `${side}${row.injury_type || "Undisclosed"}`,
      date: parseDate(row.updated_at_utc) ?? new Date(),
      expectedReturn: parseDate(row.estimated_return_date),
    });
  }

  const since = Date.now() - SIGNING_LOOKBACK_DAYS * DAY_MS;
  const signings: Prisma.TransactionCreateManyInput[] = [];
  for (const row of active) {
    const date = parseDate(row.signed_date);
    const team = teamId.get(row.signing_team);
    const term = toInt(row.term_years);
    const aav = toInt(row.aav_usd);
    if (!date || !team || !term || !aav || date.getTime() < since || date.getTime() > Date.now()) continue;
    signings.push({
      teamId: team,
      type: "SIGNING",
      description: `Signed ${row.player_name} for ${term} year${term === 1 ? "" : "s"} at ${money(aav)} a season`,
      playersInvolved: { signing: toInt(row.player_id) },
      date,
    });
  }

  // Each reported move of a future pick. Reports often leave out whose pick it
  // was, so we list the moves and don't claim to know who owns what.
  // Kept with the run result: the DraftPick table holds one row per pick, and a
  // team can send away two picks from the same round.
  const pickMoves: PickMove[] = [];
  for (const row of trades) {
    const year = toInt(row.pick_year);
    const round = toInt(row.pick_round);
    const { receiving_team: to, from_team: from } = row;
    if (!year || !round || year < CURRENT_SEASON_END || !teamId.has(to) || !teamId.has(from)) continue;
    pickMoves.push({ from, to, year, round, conditional: row.pick_conditional === "True" });
  }

  const chunks = <T>(items: T[]) =>
    Array.from({ length: Math.ceil(items.length / CHUNK) }, (_, i) =>
      items.slice(i * CHUNK, (i + 1) * CHUNK),
    );
  await prisma.$transaction([
    // Keeps contracts an admin imported by hand
    prisma.contract.deleteMany({
      where: { OR: [{ source: null }, { source: { not: "csv-import" } }] },
    }),
    ...chunks(rows).map((data) => prisma.contract.createMany({ data })),
    prisma.injury.deleteMany({}),
    prisma.injury.createMany({ data: injuryRows }),
    prisma.transaction.deleteMany({ where: { type: { not: "TRADE" } } }),
    prisma.transaction.createMany({ data: signings }),
    prisma.draftPick.deleteMany({}),
  ]);

  return {
    contracts: rows.length,
    playersWithCurrentContract: withCurrent,
    unresolved,
    injuries: injuryRows.length,
    signings: signings.length,
    pickMoves,
    deadCap: deadCap(penalties, checkDead, toShortLabel(CURRENT_SEASON_START), active),
  };
}
