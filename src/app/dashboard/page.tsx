"use client";

import { CURRENT_SEASON_START, toShortLabel } from "@/lib/season";
import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { ValueBadge } from "@/components/ui/value-badge";
import { TeamLogo } from "@/components/ui/team-logo";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { Clock, ArrowLeftRight } from "lucide-react";
import { OnboardingTrigger } from "@/components/tour/onboarding-trigger";
import { usePageView } from "@/lib/use-track";

// ── Main page ──

export default function DashboardPage() {
  usePageView("/dashboard");
  return (
    <div className="space-y-6">
      <OnboardingTrigger />
      <div data-tour="dashboard-header">
        <PageHeader
          title="Command Center"
          subtitle="Contract value overview and intelligence feed"
        />
      </div>
      <MetricsBar />
      <CapSpaceTracker />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <TeamSnapshot />
        </div>
        <div className="space-y-6">
          <div data-tour="value-leaders">
            <LeagueValueLeaders />
          </div>
          <ExpiringContractsWatch />
        </div>
      </div>
      <LeagueTransactions />
    </div>
  );
}

// ── Key Metrics Bar ──

function MetricsBar() {
  const { data, isLoading } = trpc.dashboard.getMetrics.useQuery(undefined, {
    staleTime: 15 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-md border border-border-subtle bg-surface-1"
          />
        ))}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard
        label="Cap Hit"
        value={data.hasTeam ? formatCap(data.capHit) : "—"}
        subText={
          data.hasTeam
            ? `of ${formatCap(data.capCeiling)} ceiling`
            : "Set your team in Settings"
        }
        variant="accent"
      />
      <StatCard
        label="Avg Value Score"
        value={data.avgScore}
        subText={`${data.totalPlayers} players scored`}
        variant="info"
      />
      <StatCard
        label="Outperforming"
        value={data.outperformers}
        subText="Value score 60+"
        variant="success"
      />
      <StatCard
        label="Underperforming"
        value={data.underperformers}
        subText="Value score below 40"
        variant="danger"
      />
    </div>
  );
}

// ── Cap Space Tracker ──

function CapSpaceTracker() {
  const { data, isLoading } = trpc.dashboard.getCapSummary.useQuery(undefined, {
    staleTime: 15 * 60 * 1000,
  });

  if (isLoading) {
    return (
      <div className="h-36 animate-pulse rounded-md border border-border-subtle bg-surface-1" />
    );
  }

  if (!data) {
    return (
      <div className="rounded-md border border-border-subtle bg-surface-1 px-4 py-3">
        <p className="text-data-sm text-text-muted">
          Set your primary team in Settings to see cap space tracking.
        </p>
      </div>
    );
  }

  const usagePct = Math.min((data.currentCapHit / data.capCeiling) * 100, 100);
  const projectedPct = Math.min(
    (data.projectedNextYear / data.projectedCeiling) * 100,
    100,
  );

  return (
    <div className="rounded-md border border-border-subtle bg-surface-1 p-4">
      <h3 className="text-data-xs font-medium uppercase tracking-wider text-text-muted">
        Cap Space Tracker
      </h3>
      <div className="mt-3 space-y-4">
        {/* Current year */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-data-sm text-text-secondary">
              {toShortLabel(CURRENT_SEASON_START)} Cap Usage
            </span>
            <span className="font-mono text-data-sm text-text-primary">
              {formatCap(data.currentCapHit)} / {formatCap(data.capCeiling)}
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                usagePct > 95
                  ? "bg-danger"
                  : usagePct > 85
                    ? "bg-warning"
                    : "bg-info",
              )}
              style={{ width: `${usagePct}%` }}
            />
          </div>
          <p className="mt-1 text-data-xs text-text-muted">
            {formatCap(data.capSpace)} remaining · {data.contractCount}{" "}
            contracts
          </p>
        </div>

        {/* Projected next year */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-data-sm text-text-secondary">
              {toShortLabel(CURRENT_SEASON_START + 1)} Projected
            </span>
            <span className="font-mono text-data-sm text-text-primary">
              {formatCap(data.projectedNextYear)} /{" "}
              {formatCap(data.projectedCeiling)}
            </span>
          </div>
          <div className="h-3 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-purple transition-all duration-500"
              style={{ width: `${projectedPct}%` }}
            />
          </div>
          <p className="mt-1 text-data-xs text-text-muted">
            {formatCap(data.projectedNextYearSpace)} projected space
          </p>
        </div>
      </div>
    </div>
  );
}

// ── Team Snapshot ──

function TeamSnapshot() {
  const { data, isLoading } = trpc.dashboard.getTeamRoster.useQuery(undefined, {
    staleTime: 60 * 60 * 1000,
  });
  const router = useRouter();

  if (isLoading) {
    return (
      <SectionCard title="Team Snapshot">
        <div className="space-y-2">
          {Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className="h-10 animate-pulse rounded bg-surface-2"
            />
          ))}
        </div>
      </SectionCard>
    );
  }

  if (!data || data.players.length === 0) {
    return (
      <SectionCard title="Team Snapshot">
        <p className="py-10 text-center text-sm text-text-muted">
          No value scores calculated yet. Run a batch calculation to populate
          the dashboard.
        </p>
      </SectionCard>
    );
  }

  type Player = (typeof data)["players"][number];

  const columns: Column<Player>[] = [
    {
      key: "player",
      header: "Player",
      accessor: (row) => (
        <div className="flex items-center gap-2">
          <TeamLogo teamAbbrev={row.teamAbbreviation} size="sm" />
          <span className="font-medium text-text-primary">
            {row.playerName}
          </span>
          {!data.isTeamView && row.teamAbbreviation && (
            <span className="text-data-xs text-text-muted">
              {row.teamAbbreviation}
            </span>
          )}
        </div>
      ),
      sortValue: (row) => row.playerName,
    },
    {
      key: "position",
      header: "POS",
      accessor: (row) => row.position,
      sortValue: (row) => row.position,
      width: "55px",
    },
    {
      key: "aav",
      header: "AAV",
      accessor: (row) => (
        <span className="text-text-secondary">
          {formatAAV(row.aav)}
          {row.contractExpired && (
            <span
              className="ml-1 text-data-xs text-warning"
              title="This contract has ended and no newer deal is on file"
            >
              exp.
            </span>
          )}
        </span>
      ),
      sortValue: (row) => row.aav,
      align: "right" as const,
      width: "85px",
    },
    {
      key: "points",
      header: "PTS",
      accessor: (row) => row.points,
      sortValue: (row) => row.points,
      align: "right" as const,
      width: "55px",
    },
    {
      key: "gp",
      header: "GP",
      accessor: (row) => row.gamesPlayed,
      sortValue: (row) => row.gamesPlayed,
      align: "right" as const,
      width: "50px",
    },
    {
      key: "value",
      header: "Value",
      accessor: (row) => <ValueBadge score={row.overallScore} size="sm" />,
      sortValue: (row) => row.overallScore,
      align: "right" as const,
      width: "140px",
    },
    {
      key: "trend",
      header: "Trend",
      accessor: (row) => <Sparkline data={row.sparkline} />,
      align: "center" as const,
      width: "70px",
    },
  ];

  return (
    <SectionCard
      title={data.isTeamView ? "Your Team Snapshot" : "Top Value Players"}
      subtitle={
        data.isTeamView
          ? `${data.players.length} rostered players`
          : "League-wide · Set your team in Settings for team view"
      }
    >
      <DataTable
        columns={columns}
        data={data.players}
        keyExtractor={(row) => row.playerId}
        onRowClick={(row) => router.push(`/players/${row.playerId}`)}
      />
    </SectionCard>
  );
}

// ── League Value Leaders ──

function LeagueValueLeaders() {
  const { data, isLoading } = trpc.value.getTopValuePlayers.useQuery({
    limit: 10,
  });
  const router = useRouter();

  if (isLoading) {
    return (
      <SectionCard title="League Value Leaders">
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="h-8 animate-pulse rounded bg-surface-2"
            />
          ))}
        </div>
      </SectionCard>
    );
  }

  if (!data || data.length === 0) {
    return (
      <SectionCard title="League Value Leaders">
        <EmptyState text="No value data available" />
      </SectionCard>
    );
  }

  return (
    <SectionCard title="League Value Leaders">
      <div className="space-y-2">
        {data.map((player, i) => (
          <button
            key={player.playerId}
            onClick={() => router.push(`/players/${player.playerId}`)}
            className="group flex w-full items-center gap-3 rounded px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2"
          >
            <span className="w-5 text-right font-mono text-data-xs text-text-muted">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-data-sm font-medium text-text-primary group-hover:text-accent">
                  {player.playerName}
                </span>
                <span className="shrink-0 text-data-xs text-text-muted">
                  {player.teamAbbreviation}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${player.overallScore}%`,
                    backgroundColor: getScoreColor(player.overallScore),
                  }}
                />
              </div>
            </div>
            <span
              className="shrink-0 font-mono text-data-sm font-semibold tabular-nums"
              style={{ color: getScoreColor(player.overallScore) }}
            >
              {player.overallScore}
            </span>
          </button>
        ))}
      </div>
    </SectionCard>
  );
}

// ── Expiring Contracts Watch ──

function ExpiringContractsWatch() {
  const { data, isLoading } = trpc.dashboard.getExpiringContracts.useQuery(
    { limit: 8 },
    { staleTime: 60 * 60 * 1000 },
  );
  const router = useRouter();

  if (isLoading) {
    return (
      <SectionCard title="Expiring Contracts Watch" icon={Clock}>
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-8 animate-pulse rounded bg-surface-2"
            />
          ))}
        </div>
      </SectionCard>
    );
  }

  if (!data || data.length === 0) {
    return (
      <SectionCard title="Expiring Contracts Watch" icon={Clock}>
        <EmptyState text="No expiring contracts found" />
      </SectionCard>
    );
  }

  return (
    <SectionCard title="Expiring Contracts Watch" icon={Clock}>
      <div className="space-y-1">
        {data.map((contract) => (
          <button
            key={contract.playerId}
            onClick={() => router.push(`/players/${contract.playerId}`)}
            className="group flex w-full items-center justify-between gap-2 rounded px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-data-sm font-medium text-text-primary group-hover:text-accent">
                  {contract.playerName}
                </span>
                <span className="shrink-0 text-data-xs text-text-muted">
                  {contract.position} · {contract.teamAbbreviation}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-data-xs text-text-muted">
                {formatAAV(contract.aav)}
              </span>
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 text-data-xs font-medium",
                  contract.expiresThisYear
                    ? "bg-danger-muted text-danger"
                    : "bg-warning-muted text-warning",
                )}
              >
                {contract.expiresThisYear ? "This Yr" : "Next Yr"}
              </span>
              <span
                className="w-6 text-right font-mono text-data-sm font-semibold tabular-nums"
                style={{ color: getScoreColor(contract.overallScore) }}
              >
                {contract.overallScore}
              </span>
            </div>
          </button>
        ))}
      </div>
    </SectionCard>
  );
}

// ── League Transactions ──

const TX_COLORS: Record<string, { bg: string; text: string }> = {
  TRADE: { bg: "bg-info-muted", text: "text-info" },
  SIGNING: { bg: "bg-success-muted", text: "text-success" },
  WAIVER: { bg: "bg-warning-muted", text: "text-warning" },
  RECALL: { bg: "bg-purple-muted", text: "text-purple" },
};

type RecentTransaction = {
  id: string;
  type: string;
  description: string;
  playersInvolved: unknown;
  date: Date;
  team: { id: string; name: string; abbreviation: string };
};

type TradeSideInfo = {
  abbreviation: string;
  name: string;
  sends: string[];
};

type TradeInfo = {
  team1: TradeSideInfo;
  team2: TradeSideInfo;
  /**
   * Only a roster change is known, with nothing coming back. It may be a waiver
   * claim or a signing, so it must not be presented as a trade.
   */
  moveOnly: boolean;
};

function getTradeInfo(tx: RecentTransaction): TradeInfo | null {
  if (tx.type !== "TRADE") return null;

  const involved = tx.playersInvolved as Record<string, unknown> | null;
  if (involved && typeof involved === "object") {
    const t1 = involved.team1 as TradeSideInfo | undefined;
    const t2 = involved.team2 as TradeSideInfo | undefined;
    if (t1?.abbreviation && t2?.abbreviation) {
      const oneSided = !t1.sends?.length || !t2.sends?.length;
      return {
        moveOnly: !involved.sourceSlug && oneSided,
        team1: {
          abbreviation: t1.abbreviation,
          name: t1.name ?? t1.abbreviation,
          sends: Array.isArray(t1.sends) ? t1.sends : [],
        },
        team2: {
          abbreviation: t2.abbreviation,
          name: t2.name ?? t2.abbreviation,
          sends: Array.isArray(t2.sends) ? t2.sends : [],
        },
      };
    }
  }

  return null;
}

function formatSends(sends: string[]): string {
  if (sends.length === 0) return "Not reported";
  return sends
    .map((s) =>
      s.replace(/\bRound\s+/i, "R")
        .replace(/\bCond\.\s*/i, "C.")
        .replace(/\(\d{4}\)/g, (m) => m) // keep year
    )
    .join(", ");
}

function LeagueTransactions() {
  const { data, isLoading } = trpc.dashboard.getRecentTransactions.useQuery(
    undefined,
    { staleTime: 5 * 60 * 1000 },
  ) as { data: RecentTransaction[] | undefined; isLoading: boolean };
  const router = useRouter();

  if (isLoading) {
    return (
      <SectionCard title="League Transactions" icon={ArrowLeftRight}>
        <div className="space-y-0.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-8 animate-pulse rounded bg-surface-2" />
          ))}
        </div>
      </SectionCard>
    );
  }

  if (!data || data.length === 0) {
    return (
      <SectionCard title="League Transactions" icon={ArrowLeftRight}>
        <EmptyState text="No recent transactions" />
      </SectionCard>
    );
  }

  const needsScroll = data.length > 15;

  return (
    <SectionCard title="League Transactions" icon={ArrowLeftRight}>
      <div className={cn("divide-y divide-border-subtle", needsScroll && "max-h-[480px] overflow-y-auto")}>
        {data.map((tx) => {
          const trade = getTradeInfo(tx);

          if (trade?.moveOnly) {
            const [from, to] = trade.team1.sends.length > 0
              ? [trade.team1, trade.team2]
              : [trade.team2, trade.team1];
            return (
              <div
                key={tx.id}
                className="flex items-center gap-1.5 py-1.5 text-data-xs transition-colors hover:bg-surface-2/50"
              >
                <span className="w-10 shrink-0 text-text-muted">
                  {new Date(tx.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                </span>
                <span className="min-w-0 truncate text-text-secondary">{from.sends.join(", ")}</span>
                <TeamLogo teamAbbrev={from.abbreviation} size="sm" />
                <span className="font-semibold text-text-primary">{from.abbreviation}</span>
                <span className="shrink-0 text-text-muted">→</span>
                <TeamLogo teamAbbrev={to.abbreviation} size="sm" />
                <span className="font-semibold text-text-primary">{to.abbreviation}</span>
                <span
                  className="ml-auto shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-text-muted"
                  title="Seen as a roster change. It may be a trade, waiver claim or signing."
                >
                  Roster move
                </span>
              </div>
            );
          }

          if (trade) {
            const t1Text = formatSends(trade.team1.sends);
            const t2Text = formatSends(trade.team2.sends);
            const t1Full = trade.team1.sends.join(", ");
            const t2Full = trade.team2.sends.join(", ");

            return (
              <div
                key={tx.id}
                className="flex items-center gap-1.5 py-1.5 text-data-xs transition-colors hover:bg-surface-2/50"
              >
                <span className="w-10 shrink-0 text-text-muted">
                  {new Date(tx.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                </span>
                <div className="flex min-w-0 flex-1 items-center gap-1" title={`${trade.team1.abbreviation}: ${t1Full}`}>
                  <TeamLogo teamAbbrev={trade.team1.abbreviation} size="sm" />
                  <span className="font-semibold text-text-primary">{trade.team1.abbreviation}:</span>
                  <span className="min-w-0 truncate text-text-secondary">{t1Text}</span>
                </div>
                <span className="shrink-0 text-text-muted">⇄</span>
                <div className="flex min-w-0 flex-1 items-center gap-1" title={`${trade.team2.abbreviation}: ${t2Full}`}>
                  <TeamLogo teamAbbrev={trade.team2.abbreviation} size="sm" />
                  <span className="font-semibold text-text-primary">{trade.team2.abbreviation}:</span>
                  <span className="min-w-0 truncate text-text-secondary">{t2Text}</span>
                </div>
                <button
                  onClick={() => router.push(`/trade-analyzer?gradeTradeId=${tx.id}`)}
                  className="shrink-0 rounded bg-accent/10 px-1.5 py-0.5 font-medium text-accent transition-colors hover:bg-accent/20"
                >
                  Grade
                </button>
              </div>
            );
          }

          // Non-trade: compact single-line
          const colors = TX_COLORS[tx.type] ?? { bg: "bg-surface-2", text: "text-text-muted" };

          return (
            <div
              key={tx.id}
              className="flex items-center gap-1.5 py-1.5 text-data-xs transition-colors hover:bg-surface-2/50"
            >
              <span className="w-10 shrink-0 text-text-muted">
                {new Date(tx.date).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
              </span>
              <TeamLogo teamAbbrev={tx.team.abbreviation} size="sm" />
              <span className="shrink-0 font-medium text-text-secondary">
                {tx.team.abbreviation}
              </span>
              <span className={cn("shrink-0 rounded px-1 py-0.5 font-medium", colors.bg, colors.text)}>
                {tx.type}
              </span>
              <span className="min-w-0 flex-1 truncate text-text-secondary">
                {tx.description.length > 80 ? tx.description.slice(0, 80) + "…" : tx.description}
              </span>
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}

// ── Shared UI helpers ──

function SectionCard({
  title,
  subtitle,
  icon: Icon,
  children,
  className,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-border-subtle bg-surface-1",
        className,
      )}
    >
      <div className="border-b border-border-subtle px-4 py-3">
        <div className="flex items-center gap-2">
          {Icon && <Icon className="h-3.5 w-3.5 text-text-muted" />}
          <h3 className="text-sm font-medium text-text-primary">{title}</h3>
        </div>
        {subtitle && (
          <p className="mt-0.5 text-data-xs text-text-muted">{subtitle}</p>
        )}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <p className="py-6 text-center text-data-sm text-text-muted">{text}</p>
  );
}

function Sparkline({
  data,
  width = 60,
  height = 20,
}: {
  data: number[];
  width?: number;
  height?: number;
}) {
  if (data.length < 2) {
    return <span className="text-data-xs text-text-muted">—</span>;
  }

  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const pad = 2;

  const points = data
    .map((v, i) => {
      const x = pad + (i / (data.length - 1)) * (width - pad * 2);
      const y = pad + (1 - (v - min) / range) * (height - pad * 2);
      return `${x},${y}`;
    })
    .join(" ");

  const trending = data[data.length - 1] >= data[0];
  const color = trending ? "#10b981" : "#ef4444";

  return (
    <svg
      width={width}
      height={height}
      className="inline-block"
      aria-label={`Value trend: ${data[0]} → ${data[data.length - 1]}`}
    >
      <polyline
        points={points}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ── Formatting helpers ──

function getScoreColor(score: number): string {
  if (score >= 90) return "#10b981";
  if (score >= 75) return "#60a5fa";
  if (score >= 60) return "#fbbf24";
  if (score >= 40) return "#a78bfa";
  return "#ef4444";
}

function formatCap(value: number): string {
  return `$${(value / 1_000_000).toFixed(1)}M`;
}

function formatAAV(aav: number): string {
  if (aav >= 1_000_000) return `$${(aav / 1_000_000).toFixed(1)}M`;
  if (aav >= 1_000) return `$${Math.round(aav / 1_000)}K`;
  return `$${aav}`;
}
