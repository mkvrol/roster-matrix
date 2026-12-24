"use client";

import { useEffect } from "react";
import { trpc } from "@/lib/trpc";

const RECHECK_MS = 60 * 60 * 1000;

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
        const res = await fetch("/api/refresh", { method: "POST" });
        if (!res.ok) return;
        const { updated } = (await res.json()) as { updated: string[] };
        if (!cancelled && updated.length > 0) await utils.invalidate();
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
