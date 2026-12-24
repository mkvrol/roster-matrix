// ──────────────────────────────────────────────
// Trade Display — cleans stored transactions for the UI.
// Hides noise already in the table (same players on both sides, stray prose,
// the same trade logged on several days) without deleting anything.
// ──────────────────────────────────────────────

import { isTradeAsset } from "./trade-parser";

export interface TradeSide {
  abbreviation: string;
  name: string;
  sends: string[];
}
export interface StructuredTrade {
  team1: TradeSide;
  team2: TradeSide;
  sourceSlug?: string;
}

const REPEAT_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

function parseSide(value: unknown): TradeSide | null {
  if (!value || typeof value !== "object") return null;
  const side = value as Partial<TradeSide>;
  if (!side.abbreviation) return null;
  return {
    ...side,
    abbreviation: side.abbreviation,
    name: side.name ?? side.abbreviation,
    sends: Array.isArray(side.sends) ? side.sends.filter(isTradeAsset) : [],
  };
}

export function parseStructuredTrade(involved: unknown): StructuredTrade | null {
  if (!involved || typeof involved !== "object" || Array.isArray(involved)) return null;
  const raw = involved as Record<string, unknown>;
  const team1 = parseSide(raw.team1);
  const team2 = parseSide(raw.team2);
  if (!team1 || !team2) return null;
  return {
    team1,
    team2,
    ...(typeof raw.sourceSlug === "string" ? { sourceSlug: raw.sourceSlug } : {}),
  };
}

export function cleanTrades<
  T extends { id: string; type: string; date: Date; playersInvolved: unknown },
>(transactions: T[]): T[] {
  const kept = new Map<string, T>();
  const seen: Array<{ pair: string; player: string; time: number }> = [];

  const trades = transactions
    .filter((tx) => tx.type === "TRADE")
    .map((tx) => ({ tx, trade: parseStructuredTrade(tx.playersInvolved) }))
    // Reported trades win over ones inferred from roster changes, then the
    // earliest entry wins, since later ones are repeats.
    .sort(
      (a, b) =>
        Number(!!b.trade?.sourceSlug) - Number(!!a.trade?.sourceSlug) ||
        a.tx.date.getTime() - b.tx.date.getTime(),
    );

  for (const { tx, trade } of trades) {
    if (!trade) {
      kept.set(tx.id, tx);
      continue;
    }
    const both = new Set(trade.team1.sends.filter((p) => trade.team2.sends.includes(p)));
    const side1 = trade.team1.sends.filter((p) => !both.has(p));
    const side2 = trade.team2.sends.filter((p) => !both.has(p));
    if (side1.length === 0 && side2.length === 0) continue;

    const pair = [trade.team1.abbreviation, trade.team2.abbreviation].sort().join("-");
    const time = tx.date.getTime();
    // Picks ("2nd (2027)") can legitimately repeat, so only match on names
    const players = [...side1, ...side2].filter((p) => !/\d|considerations/i.test(p));
    const repeat = players.some((player) =>
      seen.some(
        (s) =>
          s.pair === pair &&
          s.player === player &&
          Math.abs(s.time - time) < REPEAT_WINDOW_MS,
      ),
    );
    if (repeat) continue;
    for (const player of players) seen.push({ pair, player, time });

    kept.set(tx.id, {
      ...tx,
      playersInvolved: {
        ...trade,
        team1: { ...trade.team1, sends: side1 },
        team2: { ...trade.team2, sends: side2 },
      },
    });
  }

  return transactions
    .filter((tx) => tx.type !== "TRADE" || kept.has(tx.id))
    .map((tx) => kept.get(tx.id) ?? tx);
}
