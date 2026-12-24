import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findMany: vi.fn() },
  player: { findMany: vi.fn(), update: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
  transaction: { findMany: vi.fn(), create: vi.fn() },
}));
const nhl = vi.hoisted(() => ({ getRoster: vi.fn(), getPlayerLanding: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/server/services/nhl-api/nhl-client", () => ({ nhlClient: nhl }));
import { syncRosters } from "../roster-sync";

const p = (id: number, last: string) => ({ id, firstName: { default: "Al" }, lastName: { default: last }, positionCode: "L" });
const rosters: Record<string, unknown[]> = {};

beforeEach(() => {
  vi.clearAllMocks();
  db.team.findMany.mockResolvedValue([{ id: "mtl", abbreviation: "MTL" }, { id: "det", abbreviation: "DET" }]);
  db.player.findMany.mockResolvedValue([
    { id: "p1", nhlApiId: 1, currentTeamId: "det" },
    { id: "p2", nhlApiId: 2, currentTeamId: "det" },
    { id: "p3", nhlApiId: 3, currentTeamId: "mtl" },
  ]);
  db.player.updateMany.mockResolvedValue({ count: 1 });
  db.transaction.findMany.mockResolvedValue([{ description: "Smith traded to Canadiens", playersInvolved: {} }]);
  nhl.getRoster.mockImplementation(async (t: string) => {
    if (!rosters[t]) throw new Error("down");
    return { forwards: rosters[t] };
  });
  nhl.getPlayerLanding.mockResolvedValue({ currentTeamAbbrev: "DET" });
  rosters.MTL = [p(1, "Smith"), p(2, "Jones"), p(3, "Hall")];
  rosters.DET = [p(3, "Hall"), p(4, "Newman")];
});

it("moves players, logs only unreported moves, settles double listings, adds new players", async () => {
  const r = await syncRosters();
  const teamOf = (id: string) =>
    db.player.update.mock.calls.find((c) => c[0].where.id === id)?.[0].data.currentTeamId;
  expect([teamOf("p1"), teamOf("p2"), teamOf("p3")]).toEqual(["mtl", "mtl", "det"]);
  expect(db.transaction.create.mock.calls.map((c) => c[0].data.description)).toEqual([
    "Al Jones traded from DET to MTL",
    "Al Hall traded from MTL to DET",
  ]);
  expect(r).toMatchObject({ playersUpdated: 3, playersCreated: 1, teamChanges: 3, playersReleased: 1, errors: [] });
});

it("retries a write that fails once", async () => {
  db.player.update.mockRejectedValueOnce(new Error("busy"));
  const r = await syncRosters();
  expect(r.playersUpdated).toBe(3);
  expect(r.errors).toEqual([]);
});

it("never releases anyone when a roster failed to load", async () => {
  delete rosters.DET;
  await syncRosters();
  expect(db.player.updateMany).not.toHaveBeenCalled();
});

it("fails loudly when nothing loads", async () => {
  delete rosters.DET; delete rosters.MTL;
  await expect(syncRosters()).rejects.toThrow("No NHL rosters");
});
