// ──────────────────────────────────────────────
// Trade Sync — Fetch trade reports from NHL.com and store them as
// structured two-sided transactions.
// ──────────────────────────────────────────────

import { prisma } from "@/lib/prisma";
import { parseTradeStory, plain } from "./trade-parser";

const FORGE_API = "https://forge-dapi.d3.nhle.com/v2/content/en-us/stories";
// Slugs already stored are skipped, so a long window is cheap and lets the
// list catch up by itself after missed runs.
const LOOKBACK_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

interface TradeStory {
  headline: string;
  summary: string | null;
  contentDate: string;
  slug: string;
}

async function fetchTradeStories(since: Date): Promise<TradeStory[]> {
  const all: TradeStory[] = [];

  for (let skip = 0; skip < 200; skip += 50) {
    const url = `${FORGE_API}?tags.slug=trade&context.slug=nhl&$limit=50&$skip=${skip}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`NHL.com trade feed returned HTTP ${res.status}`);
    const { items } = (await res.json()) as { items: TradeStory[] };
    if (items.length === 0) break;
    all.push(...items.filter((story) => new Date(story.contentDate) >= since));
    if (new Date(items[items.length - 1].contentDate) < since) break;
  }

  return all;
}

export async function syncTrades(): Promise<{
  tradesFound: number;
  tradesCreated: number;
  skipped: number;
  duplicatesRemoved: number;
  errors: string[];
}> {
  const result = {
    tradesFound: 0,
    tradesCreated: 0,
    skipped: 0,
    duplicatesRemoved: 0,
    errors: [] as string[],
  };

  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY_MS);
  const [stories, teams, players, existing] = await Promise.all([
    fetchTradeStories(since),
    prisma.team.findMany({ select: { id: true, abbreviation: true, name: true } }),
    prisma.player.findMany({ select: { fullName: true } }),
    prisma.transaction.findMany({
      where: { type: "TRADE", date: { gte: new Date(since.getTime() - 7 * DAY_MS) } },
      select: { id: true, date: true, description: true, playersInvolved: true },
    }),
  ]);

  // Stories drop accents; store names the way our player table spells them
  const dbName = new Map(players.map((p) => [plain(p.fullName), p.fullName]));
  const spell = (sends: string[]) => sends.map((n) => dbName.get(n) ?? n);

  const slugOf = (involved: unknown): string | null => {
    const slug = (involved as { sourceSlug?: unknown } | null)?.sourceSlug;
    return typeof slug === "string" ? slug : null;
  };
  const existingSlugs = new Set(existing.map((tx) => slugOf(tx.playersInvolved)));
  const inferred = existing.filter((tx) => !slugOf(tx.playersInvolved));

  for (const story of stories) {
    if (existingSlugs.has(story.slug)) {
      result.skipped++;
      continue;
    }
    const trade = parseTradeStory(story.headline, story.summary ?? "", teams);
    if (!trade) {
      result.skipped++;
      continue;
    }
    result.tradesFound++;
    const fromSends = spell(trade.fromSends);
    const toSends = spell(trade.toSends);

    try {
      const date = new Date(story.contentDate);
      // The morning roster sync logs moves before the report is out. Replace
      // its entries for these players; never touch other reported trades.
      const names = [...fromSends, ...toSends].filter((n) => !/\d/.test(n));
      const superseded = inferred.filter(
        (tx) =>
          Math.abs(tx.date.getTime() - date.getTime()) < 7 * DAY_MS &&
          names.some((name) => tx.description.includes(name)),
      );
      const side = (team: (typeof teams)[number], sends: string[]) => ({
        teamId: team.id,
        abbreviation: team.abbreviation,
        name: team.name,
        sends,
      });

      await prisma.$transaction([
        prisma.transaction.deleteMany({
          where: { id: { in: superseded.map((tx) => tx.id) } },
        }),
        prisma.transaction.create({
          data: {
            teamId: trade.from.id,
            type: "TRADE",
            description: story.headline,
            playersInvolved: {
              sourceSlug: story.slug,
              team1: side(trade.from, fromSends),
              team2: side(trade.to, toSends),
            },
            date,
          },
        }),
      ]);
      existingSlugs.add(story.slug);
      result.duplicatesRemoved += superseded.length;
      result.tradesCreated++;
    } catch (error) {
      result.errors.push(
        `${story.headline}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return result;
}
