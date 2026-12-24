// ──────────────────────────────────────────────
// Team Cap — one calculation for every page that shows a cap number.
//
//   roster and injured players' cap hits
//   − salary another club retains on them
//   + the part of a minor-league player's cap hit above the buried limit
//   + dead cap: retained salary, buyouts, bonus overages
//
// Long-term injured relief isn't public, so it is not included.
// ──────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_END, CURRENT_SEASON_START, SALARY_CAP } from "@/lib/season";
import type { DeadCapCharge } from "./contract-sync";

/** League minimum plus $375K: a cap hit under this costs nothing in the minors. */
const BURIED_LIMIT: Record<number, number> = { 2026: 1_225_000, 2027: 1_275_000 };

export interface CapPlayer {
  playerId: string;
  name: string;
  position: string;
  capHit: number;
  endYear: number;
  onRoster: boolean;
}
export interface TeamCap {
  players: CapPlayer[];
  rosterCap: number;
  buriedCap: number;
  deadCap: { name: string; kind: DeadCapCharge["kind"]; amount: number }[];
  totalCapHit: number;
  capSpace: number;
}

/** Newest completed run that has this field (a partial roster run leaves it out). */
export async function latestResult<T>(jobName: string, field: string): Promise<T | null> {
  const runs = await prisma.jobRun.findMany({
    where: { jobName, status: "completed" },
    orderBy: { startedAt: "desc" },
    take: 10,
    select: { result: true },
  });
  const found = runs.find((r) => (r.result as Record<string, unknown> | null)?.[field] != null);
  return (found?.result as Record<string, T> | undefined)?.[field] ?? null;
}

export function buildTeamCap(
  players: (Omit<CapPlayer, "onRoster"> & { nhlApiId: number; onRoster: boolean })[],
  charges: DeadCapCharge[],
  abbreviation: string,
  buriedLimit: number,
): TeamCap {
  // After a buyout the retained part belongs to the old deal, not the new one
  const boughtOut = new Set(charges.filter((c) => c.kind === "buyout").map((c) => c.playerNhlId));
  const retained = new Map<number, number>();
  for (const c of charges) {
    if (boughtOut.has(c.playerNhlId)) continue;
    if (c.kind === "retained" && c.playerNhlId != null && c.team !== abbreviation) {
      retained.set(c.playerNhlId, (retained.get(c.playerNhlId) ?? 0) + c.amount);
    }
  }
  const list = players.map(({ nhlApiId, ...p }) => ({
    ...p,
    capHit: p.capHit - (retained.get(nhlApiId) ?? 0),
  }));
  const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);
  const rosterCap = sum(list.filter((p) => p.onRoster).map((p) => p.capHit));
  const buriedCap = sum(
    list.filter((p) => !p.onRoster).map((p) => Math.max(0, p.capHit - buriedLimit)),
  );
  const deadCap = charges
    .filter((c) => c.team === abbreviation)
    .map(({ name, kind, amount }) => ({ name, kind, amount }));
  const totalCapHit = rosterCap + buriedCap + sum(deadCap.map((d) => d.amount));
  return {
    players: list.filter((p) => p.onRoster),
    rosterCap, buriedCap, deadCap, totalCapHit,
    capSpace: SALARY_CAP - totalCapHit,
  };
}

export async function getTeamCaps(teamIds?: string[]): Promise<Map<string, TeamCap>> {
  const [teams, contracts, injured, rosterIds, charges] = await Promise.all([
    prisma.team.findMany({
      where: teamIds ? { id: { in: teamIds } } : undefined,
      select: { id: true, abbreviation: true },
    }),
    prisma.contract.findMany({
      where: {
        startYear: { lte: CURRENT_SEASON_START },
        endYear: { gte: CURRENT_SEASON_END },
        player: { isActive: true, currentTeamId: teamIds ? { in: teamIds } : { not: null } },
      },
      orderBy: { startYear: "desc" },
      distinct: ["playerId"],
      select: {
        aav: true,
        endYear: true,
        player: {
          select: { id: true, nhlApiId: true, fullName: true, position: true, currentTeamId: true },
        },
      },
    }),
    prisma.injury.findMany({ select: { playerId: true } }),
    latestResult<number[]>("cron-roster-sync", "rosterIds"),
    latestResult<DeadCapCharge[]>("cron-contract-sync", "deadCap"),
  ]);
  const hurt = new Set(injured.map((i) => i.playerId));
  const listed = rosterIds ? new Set(rosterIds) : null;
  const limit = BURIED_LIMIT[CURRENT_SEASON_START] ?? 1_225_000;

  return new Map(
    teams.map((team) => [
      team.id,
      buildTeamCap(
        contracts
          .filter((c) => c.player.currentTeamId === team.id)
          .map((c) => ({
            playerId: c.player.id,
            nhlApiId: c.player.nhlApiId,
            name: c.player.fullName,
            position: c.player.position,
            capHit: Number(c.aav),
            endYear: c.endYear,
            // Before the first roster sync with ids, count everyone
            onRoster: !listed || listed.has(c.player.nhlApiId) || hurt.has(c.player.id),
          })),
        charges ?? [],
        team.abbreviation,
        limit,
      ),
    ]),
  );
}

export async function getTeamCap(teamId: string): Promise<TeamCap> {
  const cap = (await getTeamCaps([teamId])).get(teamId);
  if (!cap) throw new Error("Team not found");
  return cap;
}

/** What is already committed for a later season, roster players only. */
export function committedCap(cap: TeamCap, seasonEnd: number): number {
  return cap.players.filter((p) => p.endYear >= seasonEnd).reduce((s, p) => s + p.capHit, 0);
}
