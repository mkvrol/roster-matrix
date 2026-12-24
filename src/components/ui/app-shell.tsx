"use client";

import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { useAutoRefresh } from "@/lib/use-auto-refresh";
import { Sidebar } from "./sidebar";
import { Header } from "./header";
import { ErrorBoundary } from "./error-boundary";
import { AIChatWidget } from "./ai-chat-widget";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isPublicPage = pathname === "/" || pathname === "/demo" || pathname.startsWith("/auth");
  const { status } = useSession();
  useAutoRefresh(!isPublicPage && status === "authenticated");

  if (isPublicPage) {
    return <>{children}</>;
  }

  return (
    <>
      <div className="flex h-screen overflow-hidden">
        <Sidebar />
        <div className="flex flex-1 flex-col overflow-hidden">
          <Header />
          <main className="flex-1 overflow-y-auto bg-surface-0 p-4 sm:p-6">
            <ErrorBoundary>{children}</ErrorBoundary>
          </main>
        </div>
      </div>
      <AIChatWidget />
    </>
  );
}
