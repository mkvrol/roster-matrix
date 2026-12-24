import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backoffMs, fetchNhl } from "../nhl-api/nhl-fetch";

const reply = (status: number, body: unknown = {}, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });

// The queue is shared, so give each test its own hour
let hour = 0;
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.now() + ++hour * 3_600_000); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("spaces requests out", async () => {
  const at: number[] = [];
  vi.stubGlobal("fetch", async () => { at.push(Date.now()); return reply(200); });
  const all = Promise.all([1, 2, 3, 4].map((n) => fetchNhl(`u${n}`)));
  await vi.advanceTimersByTimeAsync(2000);
  await all;
  for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThanOrEqual(250);
});

it("waits as long as a 429 asks, holding back everyone else too", async () => {
  const start = Date.now();
  const calls: Array<[string, number]> = [];
  let limited = true;
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push([url, Date.now() - start]);
    if (limited) { limited = false; return reply(429, {}, { "retry-after": "5" }); }
    return reply(200, { url });
  });
  const both = Promise.all([fetchNhl("a"), fetchNhl("b")]);
  await vi.advanceTimersByTimeAsync(8000);
  expect(await both).toEqual([{ url: "a" }, { url: "b" }]);
  expect(calls.slice(1).every(([, t]) => t >= 5000)).toBe(true);
});

it("gives up on a 404 at once, and on endless 429s eventually", async () => {
  const f = vi.fn(async () => reply(404));
  vi.stubGlobal("fetch", f);
  const missing = expect(fetchNhl("x")).rejects.toThrow("404");
  await vi.advanceTimersByTimeAsync(1000);
  await missing;
  expect(f).toHaveBeenCalledTimes(1);
  vi.stubGlobal("fetch", async () => reply(429));
  const limited = expect(fetchNhl("y")).rejects.toThrow("429");
  await vi.advanceTimersByTimeAsync(120_000);
  await limited;
});

it("caps the wait", () => {
  expect(backoffMs(0, null)).toBe(2000);
  expect(backoffMs(9, null)).toBe(30_000);
  expect(backoffMs(0, "600")).toBe(30_000);
});
