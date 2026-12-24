import { describe, expect, it } from "vitest";
import { parseScoutQuery as parse } from "../scout-query";

const M = 1_000_000;
const money = (q: string) => { const f = parse(q); return [f.aavMin, f.aavMax]; };

describe("parseScoutQuery", () => {
  it("handles every suggested prompt", () => {
    expect(parse("We need a backup goalie under $2M who can handle 25-30 starts"))
      .toEqual({ positions: ["G"], teams: [], aavMax: 2 * M, expiring: false });
    expect(parse("I need a top-4 right-handed defenseman under $5M AAV with at least 2 years left on their deal"))
      .toEqual({ positions: ["D"], teams: [], aavMax: 5 * M, expiring: false });
    expect(parse("Find me a power play specialist winger who can score 25+ goals and won't cost more than $7M"))
      .toEqual({ positions: ["LW", "RW"], teams: [], aavMax: 7 * M, expiring: false });
    expect(parse("Who's the best value center available for a team trying to win now?"))
      .toEqual({ positions: ["C"], teams: [], expiring: false });
    expect(parse("Show me the best-performing players still on entry-level contracts").ageMax).toBe(25);
  });
  it("reads salary ranges only when they are money", () => {
    expect(money("center $4-8M")).toEqual([4 * M, 8 * M]);
    expect(money("center between $4M to $8M")).toEqual([4 * M, 8 * M]);
    expect(money("4.5 - 6 million winger")).toEqual([4.5 * M, 6 * M]);
    expect(money("goalie with 25-30 starts")).toEqual([undefined, undefined]);
    expect(money("over $6M")).toEqual([6 * M, undefined]);
    expect(money("at least 20 goals")).toEqual([undefined, undefined]);
  });
  it("doesn't confuse ordinary words with teams or positions", () => {
    expect(parse("always healthy, min 20 games")).toMatchObject({ teams: [], positions: [] });
    expect(parse("left winger from MIN")).toMatchObject({ teams: ["MIN"], positions: ["LW"] });
  });
  it("reads ages without mixing them up with money or stats", () => {
    expect(parse("defenseman under 25").ageMax).toBe(25);
    expect(parse("under 10 million").ageMax).toBeUndefined();
    expect(parse("under 20 goals").ageMax).toBeUndefined();
    expect(parse("goalie older than 30").ageMin).toBe(30);
  });
});
