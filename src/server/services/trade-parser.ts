// ──────────────────────────────────────────────
// Trade Parser — turns an NHL.com trade story into two structured sides.
// Pure functions, no I/O. Returns null when a story isn't a trade report,
// so opinion pieces and trackers never end up in the transactions list.
// ──────────────────────────────────────────────

export interface TeamRef {
  abbreviation: string;
  name: string;
}

export interface ParsedTrade<T extends TeamRef = TeamRef> {
  /** Team that gave up the headline player(s) */
  from: T;
  /** Team that acquired them */
  to: T;
  fromSends: string[];
  toSends: string[];
}

const ROUNDS: Record<string, string> = {
  first: "1st", second: "2nd", third: "3rd", fourth: "4th",
  fifth: "5th", sixth: "6th", seventh: "7th",
};
const COUNTS: Record<string, number> = { two: 2, three: 3, four: 4 };
const POSITION_WORDS =
  /^(?:(?:the\s+rights\s+to|unsigned|restricted free agent|prospects?|forwards?|defensem[ae]n|goalies?|goaltenders?|centers?|wingers?)\s+)+/i;

/** Strip accents, so "Montréal" matches "Montreal". */
export function plain(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
}

/** Split into sentences without breaking on "St.", "No.", "A.J." or "Jr.". */
function sentences(text: string): string[] {
  const DOT = "\u0001";
  return text
    .replace(/\b(St|No|Jr|Sr|vs|Oct|Nov|Dec|Jan|Feb|Aug|Sept)\./g, `$1${DOT}`)
    .replace(/\b([A-Z])\./g, `$1${DOT}`)
    .split(/(?<=\.)\s+|\n+/)
    .map((s) => s.split(DOT).join(".").trim())
    .filter(Boolean);
}

export function parseAssets(text: string): string[] {
  const cleaned = text
    .replace(/\s+for the (?:rights|\d|defenseman|forward|goalie|goaltender)[\s\S]*$/i, "")
    .replace(/,?\s+(?:with|which|who|that|while)\s[\s\S]*$/i, "")
    .replace(/\s+in (?:the trade|the deal|return|exchange)\b[\s\S]*$/i, "")
    .replace(/\s+on (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b/gi, "")
    .replace(/\s*\((?:No\. \d+|forward[^)]*|defenseman[^)]*|goalie[^)]*)\)/gi, "")
    .replace(/[.\s]+$/, "");

  const items: string[] = [];
  for (const raw of cleaned.split(/,\s+(?:and\s+)?|\s+and\s+/)) {
    const part = raw.trim();
    if (!part) continue;

    if (/future considerations/i.test(part)) {
      items.push("Future considerations");
      continue;
    }
    const overall = part.match(/\bNo\. (\d+) pick(?:\s+in\s+(?:the\s+)?(\d{4}))?/i);
    if (overall) {
      items.push(`No. ${overall[1]} pick${overall[2] ? ` (${overall[2]})` : ""}`);
      continue;
    }
    const pick = part.match(
      /(?:\b(two|three|four)\s+)?(conditional\s+)?(\w+)-round\s+(?:draft\s+)?(?:picks?|selections?)(?:\s+in\s+(?:the\s+)?(\d{4}))?/i,
    );
    if (pick) {
      const label = `${pick[2] ? "Cond. " : ""}${ROUNDS[pick[3].toLowerCase()] ?? pick[3]}${pick[4] ? ` (${pick[4]})` : ""}`;
      const count = pick[1] ? COUNTS[pick[1].toLowerCase()] : 1;
      items.push(count > 1 ? `${count}x ${label}` : label);
      continue;
    }
    const name = part.replace(/^(?:an?|the)\s+(?=[a-z])/, "").replace(POSITION_WORDS, "").trim();
    if (looksLikeName(name)) items.push(name);
  }
  return items;
}

function looksLikeName(text: string): boolean {
  const words = plain(text).split(/\s+/);
  return (
    words.length >= 2 &&
    words.length <= 5 &&
    /^[A-Z]/.test(words[0]) &&
    /^[A-Z]/.test(words[words.length - 1])
  );
}

/** Is this stored string a player, a pick or considerations (not stray prose)? */
export function isTradeAsset(text: string): boolean {
  return (
    looksLikeName(text) ||
    /\b(?:[1-7](?:st|nd|rd|th)|pick|picks|round|considerations|rights)\b/i.test(text)
  );
}

export function parseTradeStory<T extends TeamRef>(
  headline: string,
  summary: string,
  teams: T[],
): ParsedTrade<T> | null {
  const lines = sentences(plain(summary)).slice(0, 5);
  const names = teams.map((team) => ({ team, name: plain(team.name) }));
  const teamPattern = names
    .map((n) => n.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const tradedRe = new RegExp(
    `^(.+?)\\s+(?:(?:was|were)|had (?:his|their) rights)\\s+traded\\s+(?:back\\s+)?to\\s+(?:the\\s+)?(${teamPattern})\\s+(?:by|from)\\s+(?:the\\s+)?(${teamPattern})(.*)$`,
    "i",
  );
  const teamNamed = (name: string) =>
    names.find((n) => n.name.toLowerCase() === name.toLowerCase())?.team;

  const index = lines.findIndex((line) => tradedRe.test(line));
  if (index === -1) return null;
  const [, subject, toName, fromName, rest] = lines[index].match(tradedRe)!;
  const to = teamNamed(toName);
  const from = teamNamed(fromName);
  if (!to || !from || to === from) return null;

  let fromSends = subject
    .split(/\s*,\s*(?:and\s+)?|\s+and\s+/)
    .map((s) => s.replace(POSITION_WORDS, "").trim())
    .filter(looksLikeName);
  if (fromSends.length === 0) {
    // "The 26-year-old forward was traded..." -> the opening line names him
    const opening = lines[0].match(/^([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){1,3})\b/);
    fromSends = opening
      ? [opening[1]]
      : [plain(headline).split(/\s+traded\b/i)[0].trim()];
  }

  const toSends: string[] = [];
  // Only "...by the Jets [on Friday] for X"; a clause in between means "for"
  // belongs to something else ("...failed to report for training camp").
  const direct = rest.match(/^(?:\s+on\s+\w+)?\s+for\s+(.+)$/i);
  if (direct) toSends.push(...parseAssets(direct[1]));

  const mentions = (line: string, team: T) => {
    const full = plain(team.name);
    const nickname = full.split(" ").slice(-1)[0];
    const city = full.split(" ").slice(0, -1).join(" ");
    const words = [full, nickname, city, city.replace(/ (Maple|Golden|Blue|Red)$/, "")];
    return words.some((w) => new RegExp(`^(?:the\\s+)?(?:\\w+ )?${w}$`, "i").test(line.trim()));
  };
  for (const line of lines.slice(index + 1, index + 3)) {
    const received = line.match(/^(.{2,40}?)\s+(also\s+)?(?:received|acquired)\s+(.+)$/i);
    if (!received || /previously/i.test(received[1])) continue;
    if (mentions(received[1], from)) toSends.push(...parseAssets(received[3]));
    else if (mentions(received[1], to)) fromSends.push(...parseAssets(received[3]));
  }

  return {
    from,
    to,
    fromSends: Array.from(new Set(fromSends)),
    toSends: Array.from(new Set(toSends)),
  };
}
