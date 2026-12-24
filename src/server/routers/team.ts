// ──────────────────────────────────────────────
// Roster Matrix — Team Page Router
// Backend procedures for team overview, roster, transactions, injuries, draft picks
// ──────────────────────────────────────────────

import { committedCap, getTeamCap, latestResult } from "@/server/services/cap";
import type { PickMove } from "@/server/services/contract-sync";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";
import { cleanTrades } from "@/server/services/trade-display";
import { prisma } from "@/lib/prisma";
import {
  CURRENT_SEASON_END,
  CURRENT_SEASON_START,
  SALARY_CAP,
  SALARY_CAP_FLOOR,
  toSeasonKey,
} from "@/lib/season";


function getAge(birthDate: Date | null): number {
  if (!birthDate) return 27;
  const now = new Date();
  let years = now.getFullYear() - birthDate.getFullYear();
  if (
    now.getMonth() < birthDate.getMonth() ||
    (now.getMonth() === birthDate.getMonth() &&
      now.getDate() < birthDate.getDate())
  ) {
    years--;
  }
  return years;
}

export const teamRouter = router({
  // ── Team overview with cap breakdown ──
  getOverview: protectedProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ input }) => {
      const team = await prisma.team.findUniqueOrThrow({
        where: { id: input.teamId },
        select: {
          id: true,
          name: true,
          abbreviation: true,
          primaryColor: true,
          division: true,
          conference: true,
        },
      });

      const cap = await getTeamCap(input.teamId);
      const known = new Set(cap.players.map((p) => p.name));

      const capByPosition = { F: 0, D: 0, G: 0 };
      for (const p of cap.players) {
        const group = p.position === "G" ? "G" : p.position === "D" ? "D" : "F";
        capByPosition[group] += p.capHit;
      }

      // Regulars whose current deal isn't loaded, so the UI can say the cap
      // total is incomplete instead of presenting it as exact
      const regulars = await prisma.player.findMany({
        where: {
          currentTeamId: input.teamId,
          isActive: true,
          OR: [
            { seasonStats: { some: { season: toSeasonKey(CURRENT_SEASON_START), gamesPlayed: { gte: 10 } } } },
            { goalieStats: { some: { season: toSeasonKey(CURRENT_SEASON_START), gamesPlayed: { gte: 5 } } } },
          ],
        },
        select: { fullName: true },
      });
      const missingContracts = regulars
        .map((p) => p.fullName)
        .filter((name) => !known.has(name));

      return {
        ...team,
        missingContracts,
        cap: {
          totalCapHit: cap.totalCapHit,
          rosterCap: cap.rosterCap,
          buriedCap: cap.buriedCap,
          deadCap: cap.deadCap,
          capFloor: SALARY_CAP_FLOOR,
          capCeiling: SALARY_CAP,
          capSpace: cap.capSpace,
          activeContracts: cap.players.length,
          expiringThisYear: cap.players.filter((p) => p.endYear === CURRENT_SEASON_END).length,
          expiringNextYear: cap.players.filter((p) => p.endYear === CURRENT_SEASON_END + 1).length,
          projectedCapNextYear: committedCap(cap, CURRENT_SEASON_END + 1),
          projectedCapTwoYears: committedCap(cap, CURRENT_SEASON_END + 2),
          capByPosition,
        },
      };
    }),

  // ── Full roster with contracts, stats, and value scores ──
  getRoster: protectedProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ input }) => {
      // This season only: an old season's line would read as current
      const season = toSeasonKey(CURRENT_SEASON_START);
      const players = await prisma.player.findMany({
        where: { currentTeamId: input.teamId, isActive: true },
        select: {
          id: true,
          fullName: true,
          position: true,
          birthDate: true,
          shootsCatches: true,
          contracts: {
            where: { status: "ACTIVE" },
            orderBy: { startYear: "desc" as const },
            select: {
              aav: true,
              startYear: true,
              endYear: true,
              totalYears: true,
              status: true,
              hasNTC: true,
              hasNMC: true,
            },
            take: 1,
          },
          seasonStats: {
            where: { season },
            select: {
              gamesPlayed: true,
              goals: true,
              assists: true,
              points: true,
            },
            take: 1,
          },
          goalieStats: {
            where: { season },
            select: {
              gamesPlayed: true,
              gamesStarted: true,
              wins: true,
              savePercentage: true,
              goalsAgainstAvg: true,
            },
            take: 1,
          },
          valueScores: {
            orderBy: { calculatedAt: "desc" },
            select: {
              overallScore: true,
              grade: true,
            },
            take: 1,
          },
        },
      });

      const roster = players.map((p) => {
        const contract = p.contracts[0] ?? null;
        const age = getAge(p.birthDate);
        const yearsRemaining = contract
          ? contract.endYear - CURRENT_SEASON_END
          : 0;
        const isGoalie = p.position === "G";

        return {
          id: p.id,
          fullName: p.fullName,
          position: p.position,
          shootsCatches: p.shootsCatches,
          age,
          contract: contract
            ? {
                aav: Number(contract.aav),
                startYear: contract.startYear,
                endYear: contract.endYear,
                totalYears: contract.totalYears,
                status: contract.status,
                hasNTC: contract.hasNTC,
                hasNMC: contract.hasNMC,
              }
            : null,
          yearsRemaining,
          stats: isGoalie
            ? null
            : p.seasonStats[0]
              ? {
                  gamesPlayed: p.seasonStats[0].gamesPlayed,
                  goals: p.seasonStats[0].goals,
                  assists: p.seasonStats[0].assists,
                  points: p.seasonStats[0].points,
                }
              : null,
          goalieStats: isGoalie
            ? p.goalieStats[0]
              ? {
                  gamesPlayed: p.goalieStats[0].gamesPlayed,
                  gamesStarted: p.goalieStats[0].gamesStarted,
                  wins: p.goalieStats[0].wins,
                  savePercentage: Number(p.goalieStats[0].savePercentage),
                  goalsAgainstAvg: Number(p.goalieStats[0].goalsAgainstAvg),
                }
              : null
            : null,
          value: p.valueScores[0]
            ? {
                overallScore: p.valueScores[0].overallScore,
                grade: p.valueScores[0].grade,
              }
            : null,
        };
      });

      // Sort: Forwards (by points desc), Defensemen (by points desc), Goalies (by GP desc)
      const forwards = roster
        .filter((p) => ["C", "LW", "RW"].includes(p.position))
        .sort((a, b) => (b.stats?.points ?? 0) - (a.stats?.points ?? 0));
      const defensemen = roster
        .filter((p) => p.position === "D")
        .sort((a, b) => (b.stats?.points ?? 0) - (a.stats?.points ?? 0));
      const goalies = roster
        .filter((p) => p.position === "G")
        .sort(
          (a, b) =>
            (b.goalieStats?.gamesPlayed ?? 0) -
            (a.goalieStats?.gamesPlayed ?? 0),
        );

      return [...forwards, ...defensemen, ...goalies];
    }),

  // ── Recent transactions ──
  getTransactions: protectedProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ input }) => {
      const transactions = await prisma.transaction.findMany({
        where: { teamId: input.teamId },
        orderBy: { date: "desc" },
        take: 60,
        select: {
          id: true,
          type: true,
          description: true,
          playersInvolved: true,
          date: true,
        },
      });
      const seen = new Set<string>();
      return cleanTrades(transactions)
        .reverse()
        .filter((tx) => !seen.has(tx.description) && !!seen.add(tx.description))
        .reverse()
        .slice(0, 20)
        .map((tx) =>
          // Seen only as a roster change: could be a waiver claim or signing
          tx.type === "TRADE" && Array.isArray(tx.playersInvolved)
            ? {
                ...tx,
                type: "MOVE",
                description: tx.description.replace(" traded from ", " moved from "),
              }
            : tx,
        );
    }),

  // ── Current injuries ──
  getInjuries: protectedProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ input }) => {
      return prisma.injury.findMany({
        where: { teamId: input.teamId },
        select: {
          id: true,
          type: true,
          description: true,
          date: true,
          expectedReturn: true,
          player: {
            select: {
              id: true,
              fullName: true,
              position: true,
            },
          },
        },
      });
    }),

  // ── Future draft picks that have changed hands, as reported ──
  getDraftPicks: protectedProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ input }) => {
      const [team, all] = await Promise.all([
        prisma.team.findUniqueOrThrow({
          where: { id: input.teamId },
          select: { abbreviation: true },
        }),
        latestResult<PickMove[]>("cron-contract-sync", "pickMoves"),
      ]);
      const moves = (all ?? [])
        .filter((p) => p.year >= CURRENT_SEASON_END)
        .sort((a, b) => a.year - b.year || a.round - b.round)
        .map((p, i) => ({ ...p, id: String(i) }));
      const view = (p: (typeof moves)[number], otherTeam: string) => ({
        id: p.id, year: p.year, round: p.round, otherTeam,
        condition: p.conditional ? "Conditional" : null,
      });
      return {
        acquired: moves.filter((p) => p.to === team.abbreviation).map((p) => view(p, p.from)),
        tradedAway: moves.filter((p) => p.from === team.abbreviation).map((p) => view(p, p.to)),
      };
    }),
});
