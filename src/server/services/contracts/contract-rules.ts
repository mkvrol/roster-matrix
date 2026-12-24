// ──────────────────────────────────────────────
// Contract Rules — turns two public contract datasets into one answer per
// player. Pure functions, no database or network.
//
//   main:  HockeySkytte/nhl_contracts   NHLPA salary and cap hit per season
//   check: ehlersio/nhl-contracts       signings from club and NHL.com reports
//
// Cap hits come from the main set. End years are cross-checked, because the
// main set sometimes counts an extension from the year it was signed.
// ──────────────────────────────────────────────

import { toShortLabel } from "@/lib/season";

export type CsvRow = Record<string, string>;

export interface Clause {
  kind: string;
  from: number | null;
  to: number | null;
  listSize: number | null;
}

/** One contract. endYear is the year it expires: 2027 for a deal through 2026-27. */
export interface ResolvedContract {
  team: string;
  startYear: number;
  endYear: number;
  aav: number;
  salaries: Record<string, number>;
  signingType: "ELC" | "RFA" | "UFA" | null;
  signedDate: string | null;
}

export interface OtherSource {
  start: number;
  term: number | null;
  /** First year of the last season, like the season labels. */
  lastSeason: number;
  amount: number | null;
  tiers: string;
}

const MAX_TERM = 8;

export const toInt = (v: string | undefined): number | null => {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
export const seasonStart = (v: string | undefined): number | null => {
  const m = /^(\d{4})-\d{2}$/.exec(v ?? "");
  return m ? Number(m[1]) : null;
};

type YearlyPay = Record<string, { team?: string; aav_usd?: number; total_salary_usd?: number }>;
export function yearlyPay(row: CsvRow): YearlyPay {
  try {
    return JSON.parse(row.yearly_compensation_json || "{}") as YearlyPay;
  } catch {
    return {};
  }
}

/** First season in a row, up to the current one, paid at this cap hit. */
export function firstSeasonAt(pay: YearlyPay, aav: number, current: number): number {
  let start = current;
  while (pay[toShortLabel(start - 1)]?.aav_usd === aav) start--;
  return start;
}

export function parseOther(row: CsvRow): OtherSource | null {
  const start = seasonStart(row.start_season);
  const lastSeason = seasonStart(row.end_season);
  if (start == null || lastSeason == null || lastSeason < start) return null;
  if (row.contract_type === "PTO") return null;
  return {
    start,
    lastSeason,
    term: toInt(row.term_years),
    amount: toInt(row.cap_hit_usd) ?? toInt(row.aav_usd),
    tiers: row.tiers ?? "",
  };
}

/** Same deal? Reported figures are often rounded, so allow 1%. */
const sameMoney = (a: number | null, b: number) =>
  a == null || Math.abs(a - b) <= Math.max(60_000, b * 0.01);

export interface ElcInfo {
  birthDate: Date | null;
  signedDate: string | null;
  gamesBySeason: Map<number, number>;
}

/**
 * Last season of a three-year entry-level deal. It slides a year when an 18 or
 * 19 year old plays fewer than 10 NHL games, unless he signed during that season.
 */
export function entryLevelLastSeason(start: number, info: ElcInfo, current: number): number | null {
  if (!info.birthDate) return null;
  let slides = 0;
  for (let season = start; season <= current && slides < 2; season++) {
    const sept15 = Date.UTC(season, 8, 15);
    const age = (sept15 - info.birthDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    const signedMidSeason =
      info.signedDate != null &&
      info.signedDate >= `${season + 1}-01-01` &&
      info.signedDate < `${season + 1}-07-01`;
    if (age >= 20 || signedMidSeason || (info.gamesBySeason.get(season) ?? 0) >= 10) break;
    slides++;
  }
  return start + 2 + slides;
}

/** First year of the final season, or null when the sources can't settle it. */
export function resolveLastSeason(
  main: { start: number | null; term: number | null; last: number | null; entryLevel: boolean },
  other: OtherSource | null,
  paidSince: number,
  current: number,
  elc: ElcInfo,
): number | null {
  const valid = (last: number | null) =>
    last != null && last >= current && last < current + MAX_TERM ? last : null;

  if (main.entryLevel) {
    if (main.last != null) return valid(main.last);
    const slid = entryLevelLastSeason(paidSince, elc, current);
    return valid(slid) ?? valid(other?.lastSeason ?? null);
  }

  // Archived pages only list the first six seasons, so they can't prove a term
  const archiveOnly = other != null && /^E+$/.test(other.tiers);
  const otherFits =
    other != null &&
    other.start === paidSince &&
    other.term != null &&
    other.start + other.term - 1 === other.lastSeason &&
    !(archiveOnly && other.term !== main.term);

  if (main.start != null && main.term != null) {
    if (main.start === paidSince) return valid(main.start + main.term - 1);
    if (otherFits) return valid(other.lastSeason);
    // Counted from the signing year: the money shows when it really began
    if (main.start < paidSince) return valid(paidSince + main.term - 1);
    // A renewal at the same price, so pay can't show where it began
    if (other && other.start > paidSince && /[AB]/.test(other.tiers)) return valid(other.lastSeason);
    return valid(main.last);
  }
  return valid(other?.lastSeason ?? null) ?? valid(main.last);
}

/** The deal a player is on this season. */
export function currentContract(
  row: CsvRow,
  others: OtherSource[],
  current: number,
  elc: Omit<ElcInfo, "signedDate">,
): ResolvedContract | null {
  const aav = toInt(row.aav_usd);
  if (aav == null || aav < 500_000 || aav > 30_000_000) return null;
  const pay = yearlyPay(row);
  const paidSince = firstSeasonAt(pay, aav, current);
  const status = row.signing_status;
  const signedDate = row.signed_date || null;
  // Unlabelled young players on entry-level money
  const entryLevel =
    status === "ELC" ||
    (!status && aav <= 1_000_000 && elc.birthDate != null &&
      elc.birthDate.getTime() > Date.UTC(current - 23, 0, 1));
  const other =
    others
      .filter((o) => o.start <= current && o.lastSeason >= current && sameMoney(o.amount, aav))
      .sort((a, b) => b.start - a.start)[0] ?? null;

  const last = resolveLastSeason(
    {
      start: seasonStart(row.start_season),
      term: toInt(row.term_years),
      last: seasonStart(row.end_season),
      entryLevel,
    },
    other,
    paidSince,
    current,
    { ...elc, signedDate },
  );
  if (last == null) return null;

  const mainStart = seasonStart(row.start_season);
  const start =
    mainStart != null && mainStart > paidSince && mainStart <= current && !entryLevel
      ? mainStart
      : paidSince;
  const salaries: Record<string, number> = {};
  for (let y = start; y <= current; y++) {
    const salary = pay[toShortLabel(y)]?.total_salary_usd;
    if (salary != null) salaries[toShortLabel(y)] = salary;
  }
  return {
    team: row.current_team || row.signing_team,
    startYear: start,
    endYear: last + 1,
    aav,
    salaries,
    signingType: entryLevel ? "ELC" : status === "RFA" || status === "UFA" ? status : null,
    signedDate,
  };
}

/** "6y $7,200,000 (2027-28..2032-33)" */
export function futureContract(row: CsvRow, current: number): ResolvedContract | null {
  const m = /^(\d+)y \$([\d,]+) \((\d{4})-\d{2}\.\.(\d{4})-\d{2}\)/.exec(
    row.future_extension_summary ?? "",
  );
  if (!m) return null;
  const [term, aav, start, last] = [m[1], m[2].replace(/,/g, ""), m[3], m[4]].map(Number);
  if (start <= current || last - start + 1 !== term || term > MAX_TERM) return null;
  return {
    team: row.current_team,
    startYear: start,
    endYear: last + 1,
    aav,
    salaries: {},
    signingType: null,
    signedDate: null,
  };
}

/** A finished deal, from the seasons the player was actually paid. */
export function pastContract(row: CsvRow, current: number): ResolvedContract | null {
  const start = seasonStart(row.start_season);
  const last = seasonStart(row.observed_end_season || row.end_season);
  const aav = toInt(row.aav_usd);
  if (start == null || last == null || aav == null || last >= current || last < start) return null;
  const salaries: Record<string, number> = {};
  for (const [label, pay] of Object.entries(yearlyPay(row))) {
    if (pay.total_salary_usd != null) salaries[label] = pay.total_salary_usd;
  }
  const status = row.signing_status;
  return {
    team: row.signing_team,
    startYear: start,
    endYear: last + 1,
    aav,
    salaries,
    signingType: status === "ELC" || status === "RFA" || status === "UFA" ? status : null,
    signedDate: row.signed_date || null,
  };
}

/** Trade protection in force this season, in words, or null when none is reported. */
export function protection(clauses: Clause[], season: number) {
  const active = clauses.filter(
    (c) => (c.from == null || c.from <= season) && (c.to == null || c.to >= season),
  );
  const noMove = active.some((c) => c.kind === "NMC" || c.kind === "M-NMC");
  const noTrade = active.some((c) => c.kind === "NTC" || c.kind === "M-NTC");
  if (!noMove && !noTrade) return { hasNMC: false, hasNTC: false, details: null };
  const words = active.map((c) => {
    if (c.kind === "NMC") return "Full no-move clause";
    if (c.kind === "NTC") return "Full no-trade clause";
    const name = c.kind === "M-NMC" ? "Modified no-move clause" : "Modified no-trade clause";
    return c.listSize ? `${name} (${c.listSize}-team list)` : name;
  });
  return { hasNMC: noMove, hasNTC: noTrade, details: Array.from(new Set(words)).join(", ") };
}
