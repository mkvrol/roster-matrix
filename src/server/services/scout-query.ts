// ──────────────────────────────────────────────
// Scout Query — reads search filters out of a plain-English request.
// Pure function. When a number is ambiguous it is ignored: a missing filter
// still leaves good candidates, a wrong one can return nobody.
// ──────────────────────────────────────────────

export interface ScoutFilters {
  positions: string[];
  teams: string[];
  aavMin?: number;
  aavMax?: number;
  ageMin?: number;
  ageMax?: number;
  minScore?: number;
  maxScore?: number;
  expiring: boolean;
}

const POSITIONS: Array<[RegExp, string[]]> = [
  [/\b(?:cent(?:er|re)s?|centermen|[1-4]c)\b/, ["C"]],
  [/\b(?:left[- ]wing(?:er)?s?|lw)\b/, ["LW"]],
  [/\b(?:right[- ]wing(?:er)?s?|rw)\b/, ["RW"]],
  [/(?<!left[- ])(?<!right[- ])\bwing(?:er)?s?\b/, ["LW", "RW"]],
  [/\bforwards?\b/, ["C", "LW", "RW"]],
  [/\b(?:defen[cs]e(?:m[ae]n)?|d-?m[ae]n|rhd|lhd|blueliners?)\b/, ["D"]],
  [/\b(?:goalies?|goaltenders?|netminders?)\b/, ["G"]],
];

const TEAMS = ["ANA","BOS","BUF","CAR","CBJ","CGY","CHI","COL","DAL","DET","EDM","FLA","LAK","MIN","MTL","NJD","NSH","NYI","NYR","OTT","PHI","PIT","SEA","SJS","STL","TBL","TOR","UTA","VAN","VGK","WPG","WSH"];

// Money must look like money: "$5", "$5M", "5M", "5 million". A bare number is
// starts, goals, games, years or an age.
const MONEY = String.raw`(?:\$\s*(\d+(?:\.\d+)?)\s*(?:m(?:il(?:lion)?)?)?|(\d+(?:\.\d+)?)\s*m(?:il(?:lion)?)?)\b`;
const UP_TO = String.raw`(?:under|below|less than|cheaper than|at most|up to|max(?:imum)?(?: of)?|no more than|not? (?:cost )?more than|(?:won't|doesn't|not) cost more than)`;
const AT_LEAST = String.raw`(?:over|above|more than|at least|min(?:imum)?(?: of)?)`;

const dollars = (...groups: Array<string | undefined>) =>
  parseFloat(groups.find((g) => g !== undefined)!) * 1_000_000;

export function parseScoutQuery(message: string): ScoutFilters {
  const msg = message.toLowerCase().replace(/[’‘]/g, "'");
  const has = (...words: string[]) => words.some((w) => msg.includes(w));

  const filters: ScoutFilters = {
    positions: Array.from(
      new Set(POSITIONS.flatMap(([re, positions]) => (re.test(msg) ? positions : []))),
    ),
    // Case-sensitive, so "min 20 games" isn't Minnesota
    teams: TEAMS.filter((abbr) => new RegExp(`\\b${abbr}\\b`).test(message)),
    expiring: /\b(?:expir\w*|ufas?|rentals?|deadline)\b/.test(msg),
  };

  const range = msg.match(
    /(\$?)\s*(\d+(?:\.\d+)?)\s*(m(?:il(?:lion)?)?)?\s*(?:-|–|to)\s*(\$?)\s*(\d+(?:\.\d+)?)\s*(m(?:il(?:lion)?)?)?\b/,
  );
  const upTo = msg.match(new RegExp(`${UP_TO}\\s*${MONEY}`));
  if (range && (range[1] || range[3] || range[4] || range[6])) {
    filters.aavMin = dollars(range[2]);
    filters.aavMax = dollars(range[5]);
  } else {
    if (upTo) filters.aavMax = dollars(upTo[1], upTo[2]);
    // "won't cost more than $7M" is a ceiling, not a floor
    const rest = upTo ? msg.replace(upTo[0], " ") : msg;
    const atLeast = rest.match(new RegExp(`${AT_LEAST}\\s*${MONEY}`));
    if (atLeast) filters.aavMin = dollars(atLeast[1], atLeast[2]);
  }

  const younger =
    msg.match(/\b(?:younger than|under the age of)\s*(\d{2})\b/) ??
    msg.match(/\b(?:under|below)\s*(\d{2})\b(?!\s*(?:m\b|mil|goals|assists|points|games|starts|%|\.))/);
  if (younger) filters.ageMax = parseInt(younger[1], 10);
  const older =
    msg.match(/\b(?:older than|over the age of)\s*(\d{2})\b/) ??
    msg.match(/\b(?:over|above)\s*(\d{2})\s*(?:years|yrs)\b/);
  if (older) filters.ageMin = parseInt(older[1], 10);
  if (/\b(?:young\w*|prospects?|elcs?|entry[- ]level)\b/.test(msg)) filters.ageMax ??= 25;
  if (/\b(?:veterans?|experienced)\b/.test(msg)) filters.ageMin ??= 30;

  if (has("overperform", "outperform", "great value", "bargain")) filters.minScore = 70;
  if (has("underperform", "overpaid", "bad value", "bad contract")) filters.maxScore = 45;

  return filters;
}
