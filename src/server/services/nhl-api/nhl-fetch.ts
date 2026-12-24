// ──────────────────────────────────────────────
// NHL Fetch — the only way to call the NHL APIs.
// They answer 429 when called too quickly, so every request goes through one
// queue with a pause between calls, and a 429 makes the whole queue wait.
// ──────────────────────────────────────────────

const GAP_MS = 250;
const MAX_ATTEMPTS = 6;
const MAX_WAIT_MS = 30_000;
const TIMEOUT_MS = 15_000;
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

export class NHLApiError extends Error {
  constructor(
    public status: number,
    public url: string,
    message: string,
  ) {
    super(message);
    this.name = "NHLApiError";
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let nextSlot = 0;

async function waitForSlot(): Promise<void> {
  // Re-check after sleeping: a 429 elsewhere may have pushed the queue back
  for (;;) {
    const now = Date.now();
    if (now >= nextSlot) {
      nextSlot = now + GAP_MS;
      return;
    }
    await sleep(nextSlot - now);
  }
}

/** How long to back off: what the server asks for, else 2s, 4s, 8s, 16s, 30s. */
export function backoffMs(attempt: number, retryAfter: string | null): number {
  const asked = retryAfter ? Number(retryAfter) * 1000 : NaN;
  const wait = Number.isFinite(asked) && asked > 0 ? asked : 2000 * 2 ** attempt;
  return Math.min(wait, MAX_WAIT_MS);
}

export async function fetchNhl<T>(url: string): Promise<T> {
  let last = new NHLApiError(0, url, "NHL API: no response");
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    await waitForSlot();
    let retryAfter: string | null = null;
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return (await response.json()) as T;
      last = new NHLApiError(
        response.status,
        url,
        `NHL API error: ${response.status} ${response.statusText}`,
      );
      if (!RETRY_STATUS.has(response.status)) throw last;
      retryAfter = response.headers.get("retry-after");
    } catch (error) {
      if (error === last) throw error;
      last = new NHLApiError(
        0,
        url,
        `NHL API network error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (attempt < MAX_ATTEMPTS - 1) {
      nextSlot = Math.max(nextSlot, Date.now() + backoffMs(attempt, retryAfter));
    }
  }
  throw last;
}
