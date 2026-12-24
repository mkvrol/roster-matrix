"use client";

import { useEffect } from "react";
import { trpc } from "@/lib/trpc";

const RECHECK_MS = 60 * 60 * 1000;
/** Safety stop for the "something is still waiting" loop. */
const MAX_PASSES = 30;

/**
 * Keeps NHL data current without anyone pressing a button. The server decides
 * whether anything is old; if it updated something, the open page reloads its
 * numbers in place.
 */
export function useAutoRefresh(enabled: boolean) {
  const utils = trpc.useUtils();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const refresh = async () => {
      try {
        for (let pass = 0; pass < MAX_PASSES && !cancelled; pass++) {
          const res = await fetch("/api/refresh", { method: "POST" });
          if (!res.ok) return;
          const { updated, more } = (await res.json()) as { updated: string[]; more?: boolean };
          if (!cancelled && updated.length > 0) await utils.invalidate();
          if (!more || updated.length === 0) return;
        }
      } catch {
        // Offline or signed out: the next visit tries again
      }
    };
    void refresh();
    const timer = setInterval(refresh, RECHECK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // utils is stable for the life of the provider
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}
