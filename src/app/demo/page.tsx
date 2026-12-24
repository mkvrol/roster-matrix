"use client";

import { useState, useEffect } from "react";
import { signIn, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";

/** The page the visitor asked for. Only paths on this site are followed. */
function destination(): string {
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  return /^\/[^/\\]/.test(next) ? next : "/dashboard";
}

export default function DemoPage() {
  const router = useRouter();
  const { status } = useSession();
  const [error, setError] = useState("");

  useEffect(() => {
    if (status === "authenticated") {
      router.replace(destination());
      return;
    }
    if (status === "loading") return;

    // Auto sign-in as demo user
    signIn("credentials", {
      email: "demo@rostermatrix.app",
      password: "demo2025",
      redirect: false,
    }).then((result) => {
      if (result?.error) {
        setError("Free access is unavailable right now. Please try again in a minute.");
      } else {
        router.replace(destination());
      }
    });
  }, [status, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-0">
      <div className="flex flex-col items-center gap-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-accent text-xl font-bold text-white">
          RM
        </div>
        {error ? (
          <p className="text-data-sm text-danger">{error}</p>
        ) : (
          <>
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-text-muted border-t-accent" />
            <p className="text-data-sm text-text-muted">Opening Roster Matrix…</p>
          </>
        )}
      </div>
    </div>
  );
}
