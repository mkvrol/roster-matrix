// ──────────────────────────────────────────────
// Roster Sync — which player is on which team right now, plus a transaction
// entry for each move that no trade report has covered yet.
// ──────────────────────────────────────────────

import type { Position } from "@prisma/client";
import type { NHLRosterPlayer } from "@/lib/nhl-api-types";
import { prisma } from "@/lib/prisma";
import { CURRENT_SEASON_END, CURRENT_SEASON_START, toSeasonKey } from "@/lib/season";
import { nhlClient } from "@/server/services/nhl-api/nhl-client";

const WRITE_CONCURRENCY = 10;
const RECENT_TRADE_DAYS = 45;

const POSITIONS: Record<string, Position> = { C: "C", L: "LW", R: "RW", D: "D", G: "G" };

function parseBirthDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

export async function syncRosters() {
  const result = {
    playersUpdated: 0,
    playersCreated: 0,
    teamChanges: 0,
    transactionsCreated: 0,
    playersReleased: 0,
    /** Some rosters didn't download, so this run doesn't count as fresh data */
    incomplete: false,
    /** NHL ids of everyone on a roster, only when all rosters downloaded */
    rosterIds: undefined as number[] | undefined,
    errors: [] as string[],
  };
  const note = (label: string, error: unknown) =>
    result.errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);

  const teams = await prisma.team.findMany({ select: { id: true, abbreviation: true } });
  const teamById = new Map(teams.map((t) => [t.id, t.abbreviation]));
  const teamByAbbrev = new Map(teams.map((t) => [t.abbreviation, t.id]));

  // Download every roster first, so a player listed by two clubs (stale data
  // right after a trade) is settled once instead of bouncing back and forth.
  const listed = new Map<number, { player: NHLRosterPlayer; clubs: string[] }>();
  let rostersLoaded = 0;
  for (const { abbreviation } of teams) {
    try {
      const roster = await nhlClient.getRoster(abbreviation);
      const list = [
        ...(roster.forwards ?? []),
        ...(roster.defensemen ?? []),
        ...(roster.goalies ?? []),
      ];
      for (const player of list) {
        if (!player.id) continue;
        const entry = listed.get(player.id) ?? { player, clubs: [] };
        entry.clubs.push(abbreviation);
        listed.set(player.id, entry);
      }
      if (list.length > 0) rostersLoaded++;
    } catch (error) {
      note(abbreviation, error);
    }
  }
  result.incomplete = rostersLoaded < teams.length;
  if (rostersLoaded === 0) throw new Error("No NHL rosters could be loaded");

  for (const [playerId, entry] of Array.from(listed)) {
    if (entry.clubs.length < 2) continue;
    try {
      const landing = (await nhlClient.getPlayerLanding(playerId)) as {
        currentTeamAbbrev?: string;
      };
      if (landing.currentTeamAbbrev) entry.clubs = [landing.currentTeamAbbrev];
    } catch (error) {
      note(`Player ${playerId} on ${entry.clubs.join(" and ")}`, error);
    }
  }

  const [known, recentTrades] = await Promise.all([
    prisma.player.findMany({ select: { id: true, nhlApiId: true, currentTeamId: true } }),
    prisma.transaction.findMany({
      where: {
        type: "TRADE",
        date: { gte: new Date(Date.now() - RECENT_TRADE_DAYS * 24 * 60 * 60 * 1000) },
      },
      select: { description: true, playersInvolved: true },
    }),
  ]);
  const knownById = new Map(known.map((p) => [p.nhlApiId, p]));
  const tradeText = recentTrades
    .map((tx) => `${tx.description} ${JSON.stringify(tx.playersInvolved)}`)
    .join("\n");

  const syncOne = async ({ player, clubs }: { player: NHLRosterPlayer; clubs: string[] }) => {
    const teamId = clubs.length === 1 ? teamByAbbrev.get(clubs[0]) : undefined;
    if (!teamId) {
      // Still ambiguous: leave the player where he is
      note(String(player.id), `no single team (${clubs.join(", ")})`);
      return;
    }
    const firstName = player.firstName?.default ?? "Unknown";
    const lastName = player.lastName?.default ?? "Unknown";
    const fullName = `${firstName} ${lastName}`;
    const data = {
      firstName,
      lastName,
      fullName,
      position: POSITIONS[player.positionCode] ?? "C",
      shootsCatches: player.shootsCatches ?? null,
      birthDate: parseBirthDate(player.birthDate),
      heightInches: player.heightInInches ?? null,
      weightLbs: player.weightInPounds ?? null,
      isActive: true,
      headshotUrl: player.headshot ?? null,
      currentTeamId: teamId,
    };

    const existing = knownById.get(player.id);
    if (!existing) {
      await prisma.player.create({
        data: {
          ...data,
          nhlApiId: player.id,
          birthCity: player.birthCity?.default ?? null,
          birthCountry: player.birthCountry ?? null,
        },
      });
      result.playersCreated++;
      return;
    }

    await prisma.player.update({ where: { id: existing.id }, data });
    result.playersUpdated++;

    if (!existing.currentTeamId || existing.currentTeamId === teamId) return;
    result.teamChanges++;
    // Trade reports use short names ("Sam"), so the surname is enough here
    if (tradeText.includes(lastName)) return;
    const from = teamById.get(existing.currentTeamId) ?? null;
    await prisma.transaction.create({
      data: {
        teamId,
        type: "TRADE",
        description: `${fullName} traded from ${from ?? "???"} to ${clubs[0]}`,
        playersInvolved: [
          {
            playerId: existing.id,
            name: fullName,
            fromTeamId: existing.currentTeamId,
            fromTeamAbbrev: from,
            toTeamId: teamId,
            toTeamAbbrev: clubs[0],
          },
        ],
        date: new Date(),
      },
    });
    result.transactionsCreated++;
  };

  const entries = Array.from(listed.values());
  const retry: typeof entries = [];
  for (let i = 0; i < entries.length; i += WRITE_CONCURRENCY) {
    await Promise.all(
      entries.slice(i, i + WRITE_CONCURRENCY).map((entry) =>
        syncOne(entry).catch(() => {
          retry.push(entry);
        }),
      ),
    );
  }
  // Second try one at a time, so a busy database doesn't leave anyone behind
  for (const entry of retry) {
    await syncOne(entry).catch((error) => note(String(entry.player.id), error));
  }

  // Take players off a team once they are on no roster, have no current
  // contract on file and haven't played this season. Injured players under
  // contract stay. Needs every roster, or a failed download would look like
  // a whole team being released.
  if (rostersLoaded === teams.length) {
    result.rosterIds = Array.from(listed.keys());
    const season = toSeasonKey(CURRENT_SEASON_START);
    const { count } = await prisma.player.updateMany({
      where: {
        currentTeamId: { not: null },
        nhlApiId: { notIn: Array.from(listed.keys()) },
        contracts: { none: { endYear: { gte: CURRENT_SEASON_END } } },
        seasonStats: { none: { season, gamesPlayed: { gt: 0 } } },
        goalieStats: { none: { season, gamesPlayed: { gt: 0 } } },
      },
      data: { currentTeamId: null },
    });
    result.playersReleased = count;
  }

  return result;
}
