import { describe, expect, it } from "vitest";
import { parseTradeStory } from "../trade-parser";
import { cleanTrades } from "../trade-display";

const teams = [
  ["NYR", "New York Rangers"], ["BUF", "Buffalo Sabres"], ["WPG", "Winnipeg Jets"],
  ["NJD", "New Jersey Devils"], ["MTL", "Montréal Canadiens"], ["DET", "Detroit Red Wings"],
  ["STL", "St. Louis Blues"], ["ANA", "Anaheim Ducks"], ["TOR", "Toronto Maple Leafs"],
  ["CBJ", "Columbus Blue Jackets"], ["VGK", "Vegas Golden Knights"], ["FLA", "Florida Panthers"],
].map(([abbreviation, name]) => ({ abbreviation, name }));

const parse = (headline: string, summary: string) => {
  const t = parseTradeStory(headline, summary, teams);
  return t && [t.from.abbreviation, t.fromSends, t.to.abbreviation, t.toSends];
};

describe("parseTradeStory", () => {
  it("player for player", () => {
    expect(
      parse("Smith traded to Rangers by Sabres for Jones", "Al Smith was traded to the New York Rangers by the Buffalo Sabres for Bo Jones on Thursday."),
    ).toEqual(["BUF", ["Al Smith"], "NYR", ["Bo Jones"]]);
  });
  it("day before the return, and position words", () => {
    expect(
      parse("Smith traded to Devils", "Al Smith was traded to the New Jersey Devils by the Winnipeg Jets on Friday for defenseman Bo Jones.\nSmith, a 34-year-old forward, has no points in 12 games."),
    ).toEqual(["WPG", ["Al Smith"], "NJD", ["Bo Jones"]]);
  });
  it("return listed in the next sentence, accents, A.J. and St.", () => {
    expect(
      parse("Smith traded to Canadiens", "Al Smith was traded to the Montreal Canadiens by the Detroit Red Wings on Sunday, ending a long wait.\nDetroit received forward A.J. Jones, forward prospect Cy Hall, a conditional first-round pick in the 2027 NHL Draft and a second-round selection in the 2028 NHL Draft."),
    ).toEqual(["DET", ["Al Smith"], "MTL", ["A.J. Jones", "Cy Hall", "Cond. 1st (2027)", "2nd (2028)"]]);
    expect(
      parse("Smith traded to Blues", "Al Smith was traded to the St. Louis Blues by the Toronto Maple Leafs on Saturday.\nThe Maple Leafs received two third-round picks in the 2026 NHL Draft for the 29-year-old defenseman."),
    ).toEqual(["TOR", ["Al Smith"], "STL", ["2x 3rd (2026)"]]);
  });
  it("numbered picks", () => {
    expect(
      parse("x", "Al Smith was traded to the St. Louis Blues by the Anaheim Ducks on Friday.\nThe Ducks received the No. 15 pick in the 2026 NHL Draft, which they used to select forward Di Ray, as well as the No. 29 pick."),
    ).toEqual(["ANA", ["Al Smith"], "STL", ["No. 15 pick (2026)"]]);
  });
  it("rights and future considerations", () => {
    expect(
      parse("x", "Al Smith had his rights traded to the Florida Panthers by the Vegas Golden Knights for future considerations on Friday."),
    ).toEqual(["VGK", ["Al Smith"], "FLA", ["Future considerations"]]);
  });
  it("does not mistake prose for a return", () => {
    expect(
      parse("Smith traded to Devils", "Al Smith was traded to the New Jersey Devils by the Winnipeg Jets on Friday, a stay that ended after he failed to report for training camp."),
    ).toEqual(["WPG", ["Al Smith"], "NJD", []]);
  });
  it("name in the opening line", () => {
    expect(
      parse("Smith traded to Maple Leafs", "Al Smith has a new home.\nThe 26-year-old forward was traded to the Toronto Maple Leafs from the Columbus Blue Jackets on Monday as part of a six-player deal."),
    ).toEqual(["CBJ", ["Al Smith"], "TOR", []]);
  });
  it("ignores stories that aren't trade reports", () => {
    expect(parse("Trade Tracker", "Welcome to the official list of completed trades.")).toBeNull();
    expect(parse("Smith trade proof Devils can win", "NEWARK -- The acquisition of goalie Al Smith by the Devils is a change.")).toBeNull();
  });
});

describe("cleanTrades", () => {
  const tx = (id: string, day: string, a: string[], b: string[], sourceSlug?: string) => ({
    id, type: "TRADE", date: new Date(day),
    playersInvolved: {
      team1: { abbreviation: "MTL", name: "MTL", sends: a },
      team2: { abbreviation: "DET", name: "DET", sends: b },
      ...(sourceSlug ? { sourceSlug } : {}),
    },
  });
  it("removes flip-flops, prose and repeats, and keeps the reported trade", () => {
    const rows = [
      tx("flip", "2026-12-23", ["Al Smith"], ["Al Smith"]),
      tx("repeat", "2026-12-22", ["Al Smith"], []),
      tx("reported", "2026-11-23", ["Al Smith", "1st (2027)"], ["Bo Jones"], "slug"),
      tx("prose", "2026-10-24", ["training camp"], []),
      tx("other", "2026-10-01", ["Cy Hall"], ["2nd (2027)"]),
    ];
    expect(cleanTrades(rows).map((r) => r.id)).toEqual(["reported", "other"]);
  });
});
