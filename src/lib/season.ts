// ──────────────────────────────────────────────
// Roster Matrix — Season helpers
// Single source of truth for "what season is it" and the salary cap.
// Nothing here should need editing at rollover except new cap figures.
// ──────────────────────────────────────────────

/** The NHL league year turns over on July 1. Returns 2026 for the 2026-27 season. */
export function getSeasonStartYear(date: Date = new Date()): number {
  const year = date.getUTCFullYear();
  return date.getUTCMonth() >= 6 ? year : year - 1;
}

export const CURRENT_SEASON_START = getSeasonStartYear();
export const CURRENT_SEASON_END = CURRENT_SEASON_START + 1;

/** Canonical season key used in every stats table, e.g. "20262027". */
export function toSeasonKey(startYear: number): string {
  return `${startYear}${startYear + 1}`;
}

/** Short label used in the UI and in Contract.capHitByYear, e.g. "2026-27". */
export function toShortLabel(startYear: number): string {
  return `${startYear}-${String(startYear + 1).slice(2)}`;
}

/** First year of a season key. Accepts "20262027" and the legacy "2026-27". */
export function seasonKeyStartYear(season: string): number {
  return parseInt(season.slice(0, 4), 10);
}

/** Display label for a stored season key in either format: "2026–2027". */
export function formatSeasonLabel(season: string): string {
  const start = seasonKeyStartYear(season);
  return `${start}–${start + 1}`;
}

const FULL_SEASON_GAMES = 82;

/**
 * About how many games each team has played this season, so a player in
 * December isn't measured against a full year. Runs October 1 to April 15.
 */
export function teamGamesSoFar(now: Date = new Date()): number {
  const startYear = getSeasonStartYear(now);
  const start = Date.UTC(startYear, 9, 1);
  const end = Date.UTC(startYear + 1, 3, 15);
  // Summer: the numbers on file are from the season that just ended
  if (now.getTime() < start) return FULL_SEASON_GAMES;
  const share = Math.min(1, (now.getTime() - start) / (end - start));
  return Math.max(1, Math.round(share * FULL_SEASON_GAMES));
}

/** A running total at the pace of a full season. */
export function fullSeasonPace(total: number, now: Date = new Date()): number {
  return (total * FULL_SEASON_GAMES) / teamGamesSoFar(now);
}

// Upper / lower limits announced by the NHL and NHLPA.
const CAP_LIMITS: Record<number, { ceiling: number; floor: number }> = {
  2024: { ceiling: 88_000_000, floor: 65_000_000 },
  2025: { ceiling: 95_500_000, floor: 70_600_000 },
  2026: { ceiling: 104_000_000, floor: 76_900_000 },
  2027: { ceiling: 113_500_000, floor: 83_900_000 },
};
const LAST_KNOWN_CAP_YEAR = 2027;
export const CAP_GROWTH_ESTIMATE = 1.035;

function capLimit(startYear: number, key: "ceiling" | "floor"): number {
  const known = CAP_LIMITS[startYear];
  if (known) return known[key];
  const years = startYear - LAST_KNOWN_CAP_YEAR;
  if (years < 0) return CAP_LIMITS[2024][key];
  return Math.round(
    CAP_LIMITS[LAST_KNOWN_CAP_YEAR][key] * Math.pow(CAP_GROWTH_ESTIMATE, years),
  );
}

/** Cap ceiling for a season. Announced figure when known, else 3.5% growth. */
export function getCapCeiling(startYear: number): number {
  return capLimit(startYear, "ceiling");
}
export function getCapFloor(startYear: number): number {
  return capLimit(startYear, "floor");
}
export function isCapAnnounced(startYear: number): boolean {
  return startYear in CAP_LIMITS;
}

export const SALARY_CAP = getCapCeiling(CURRENT_SEASON_START);
export const SALARY_CAP_FLOOR = getCapFloor(CURRENT_SEASON_START);
