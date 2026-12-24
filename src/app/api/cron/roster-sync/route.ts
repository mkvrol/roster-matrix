import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nhlClient } from "@/server/services/nhl-api/nhl-client";
import type { NHLRosterPlayer } from "@/lib/nhl-api-types";
import type { Position } from "@prisma/client";
import { verifyCronAuth } from "../_auth";

export const maxDuration = 300;

function mapPosition(positionCode: string): Position {
  switch (positionCode) {
    case "C": return "C";
    case "L": return "LW";
    case "R": return "RW";
    case "D": return "D";
    case "G": return "G";
    default: return "C";
  }
}

function parseBirthDate(dateStr: string | undefined | null): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? null : d;
}

export async function GET(request: NextRequest) {
  if (!(await verifyCronAuth(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const startedAt = new Date();
  console.log(`[Cron:RosterSync] Starting at ${startedAt.toISOString()}`);

  const jobRun = await prisma.jobRun.create({
    data: { jobName: "cron-roster-sync", status: "started", startedAt },
  });

  const result = {
    playersUpdated: 0,
    playersCreated: 0,
    teamChanges: 0,
    transactionsCreated: 0,
    errors: [] as string[],
  };

  try {
    const teams = await prisma.team.findMany({
      select: { id: true, abbreviation: true, name: true },
    });
    const teamByAbbrev = new Map(teams.map((t) => [t.abbreviation, t]));

    // Download every roster first, so a player listed by two clubs (stale data
    // right after a trade) is settled once instead of bouncing back and forth.
    const rosters = new Map<string, NHLRosterPlayer[]>();
    const clubsByPlayer = new Map<number, string[]>();
    for (const team of teams) {
      try {
        const roster = await nhlClient.getRoster(team.abbreviation);
        const list = [
          ...(roster.forwards ?? []),
          ...(roster.defensemen ?? []),
          ...(roster.goalies ?? []),
        ];
        rosters.set(team.abbreviation, list);
        for (const player of list) {
          if (!player.id) continue;
          clubsByPlayer.set(player.id, [
            ...(clubsByPlayer.get(player.id) ?? []),
            team.abbreviation,
          ]);
        }
      } catch (error) {
        result.errors.push(
          `${team.abbreviation}: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
    for (const [playerId, clubs] of Array.from(clubsByPlayer)) {
      if (clubs.length < 2) continue;
      try {
        const landing = await nhlClient.getPlayerLanding(playerId);
        const current = (landing as { currentTeamAbbrev?: string }).currentTeamAbbrev;
        if (current) clubsByPlayer.set(playerId, [current]);
      } catch (error) {
        result.errors.push(
          `Player ${playerId} is on ${clubs.join(" and ")}: ${error instanceof Error ? error.message : error}`,
        );
      }
    }

    // Moves already on record, so one trade is never logged twice
    const recentTrades = await prisma.transaction.findMany({
      where: {
        type: "TRADE",
        date: { gte: new Date(Date.now() - 45 * 24 * 60 * 60 * 1000) },
      },
      select: { description: true, playersInvolved: true },
    });
    const recentTradeText = recentTrades
      .map((tx) => `${tx.description} ${JSON.stringify(tx.playersInvolved)}`)
      .join("\n");

    // Sync rosters for all teams
    for (const team of teams) {
      try {
        for (const player of rosters.get(team.abbreviation) ?? []) {
          if (!player.id) continue;
          // Still ambiguous, or settled as another club's player
          const clubs = clubsByPlayer.get(player.id) ?? [];
          if (clubs.length !== 1 || clubs[0] !== team.abbreviation) continue;

          const firstName = player.firstName?.default ?? "Unknown";
          const lastName = player.lastName?.default ?? "Unknown";

          const existing = await prisma.player.findUnique({
            where: { nhlApiId: player.id },
            select: { id: true, currentTeamId: true },
          });

          if (existing) {
            await prisma.player.update({
              where: { nhlApiId: player.id },
              data: {
                firstName,
                lastName,
                fullName: `${firstName} ${lastName}`,
                position: mapPosition(player.positionCode),
                shootsCatches: player.shootsCatches ?? null,
                birthDate: parseBirthDate(player.birthDate),
                heightInches: player.heightInInches ?? null,
                weightLbs: player.weightInPounds ?? null,
                isActive: true,
                headshotUrl: player.headshot ?? null,
                currentTeamId: team.id,
              },
            });
            result.playersUpdated++;

            // Detect team change → create trade transaction
            if (existing.currentTeamId && existing.currentTeamId !== team.id) {
              result.teamChanges++;
              const oldTeam = teams.find((t) => t.id === existing.currentTeamId);
              const playerName = `${firstName} ${lastName}`;
              const today = new Date();

              if (recentTradeText.includes(playerName)) continue;

              // Single transaction per trade (on new team, referencing both)
              await prisma.transaction.create({
                data: {
                  teamId: team.id,
                  type: "TRADE",
                  description: `${playerName} traded from ${oldTeam?.abbreviation ?? "???"} to ${team.abbreviation}`,
                  playersInvolved: [{
                    playerId: existing.id,
                    name: playerName,
                    fromTeamId: oldTeam?.id ?? null,
                    fromTeamAbbrev: oldTeam?.abbreviation ?? null,
                    toTeamId: team.id,
                    toTeamAbbrev: team.abbreviation,
                  }],
                  date: today,
                },
              });

              result.transactionsCreated += 1;
            }
          } else {
            await prisma.player.create({
              data: {
                nhlApiId: player.id,
                firstName,
                lastName,
                fullName: `${firstName} ${lastName}`,
                position: mapPosition(player.positionCode),
                shootsCatches: player.shootsCatches ?? null,
                birthDate: parseBirthDate(player.birthDate),
                birthCity: player.birthCity?.default ?? null,
                birthCountry: player.birthCountry ?? null,
                heightInches: player.heightInInches ?? null,
                weightLbs: player.weightInPounds ?? null,
                isActive: true,
                headshotUrl: player.headshot ?? null,
                currentTeamId: team.id,
              },
            });
            result.playersCreated++;
          }
        }
      } catch (error) {
        result.errors.push(
          `${team.abbreviation}: ${error instanceof Error ? error.message : error}`,
        );
      }
    }

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedAt.getTime();

    await prisma.jobRun.update({
      where: { id: jobRun.id },
      data: { status: "completed", completedAt, durationMs, result: result as object },
    });

    console.log(
      `[Cron:RosterSync] Complete in ${durationMs}ms — ${result.playersUpdated} updated, ${result.playersCreated} created, ${result.teamChanges} team changes, ${result.transactionsCreated} transactions`,
    );

    return NextResponse.json(result);
  } catch (error) {
    const completedAt = new Date();
    await prisma.jobRun.update({
      where: { id: jobRun.id },
      data: {
        status: "failed",
        completedAt,
        durationMs: completedAt.getTime() - startedAt.getTime(),
        error: error instanceof Error ? error.message : String(error),
      },
    });

    console.error("[Cron:RosterSync] Fatal:", error);
    return NextResponse.json(
      { error: "Roster sync failed", message: error instanceof Error ? error.message : "Unknown" },
      { status: 500 },
    );
  }
}
