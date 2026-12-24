import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const jobRun = { findMany: vi.fn(), create: vi.fn(), update: vi.fn() };
  const client: Record<string, unknown> = { jobRun, $executeRaw: vi.fn() };
  client.$transaction = (fn: (tx: unknown) => unknown) => fn(client);
  return { client, jobRun };
});
vi.mock("@/lib/prisma", () => ({ prisma: db.client }));
const syncTrades = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/trade-sync", () => ({ syncTrades }));

import { isRefreshDue, JOB_VERSION, runJob } from "../sync-jobs";

const NOW = Date.now();
const MIN = 60_000;
const run = (status: string, minutesAgo: number, version: number | null = JOB_VERSION) => ({
  status,
  startedAt: new Date(NOW - minutesAgo * MIN),
  completedAt: status === "started" ? null : new Date(NOW - minutesAgo * MIN),
  result: version ? { version } : null,
});
const due = (...runs: ReturnType<typeof run>[]) => isRefreshDue(runs, 120 * MIN, NOW);

describe("isRefreshDue", () => {
  it("runs when there is no good recent run", () => {
    expect(due()).toBe(true);
    expect(due(run("completed", 121))).toBe(true);
    expect(due(run("completed", 30, null))).toBe(true); // made by the old code
    expect(due(run("started", 10))).toBe(true); // timed out
  });
  it("waits when data is fresh, a run is under way, or one just failed", () => {
    expect(due(run("completed", 30))).toBe(false);
    expect(due(run("started", 2), run("completed", 500))).toBe(false);
    expect(due(run("failed", 5), run("completed", 500))).toBe(false);
    expect(due(run("failed", 45), run("completed", 500))).toBe(true);
  });
});

it("retries an incomplete run after a pause", () => {
  const partial = (minutesAgo: number) => ({
    ...run("completed", minutesAgo),
    result: { version: JOB_VERSION, incomplete: true },
  });
  expect(due(partial(5))).toBe(false);
  expect(due(partial(31))).toBe(true);
});

describe("runJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.jobRun.create.mockResolvedValue({ id: "job" });
  });
  it("does nothing when fresh", async () => {
    db.jobRun.findMany.mockResolvedValue([run("completed", 5)]);
    expect(await runJob("trades", { onlyIfDue: true })).toBeNull();
    expect(syncTrades).not.toHaveBeenCalled();
  });
  it("records a versioned success", async () => {
    db.jobRun.findMany.mockResolvedValue([]);
    syncTrades.mockResolvedValue({ tradesCreated: 4 });
    expect(await runJob("trades", { onlyIfDue: true })).toEqual({ tradesCreated: 4 });
    expect(db.jobRun.update.mock.calls[0][0].data).toMatchObject({
      status: "completed", result: { version: JOB_VERSION, tradesCreated: 4 },
    });
  });
  it("records failures", async () => {
    syncTrades.mockRejectedValue(new Error("feed down"));
    await expect(runJob("trades")).rejects.toThrow("feed down");
    expect(db.jobRun.update.mock.calls[0][0].data).toMatchObject({ status: "failed", error: "feed down" });
  });
});
