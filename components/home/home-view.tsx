"use client";
import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { Icon } from "@/components/icons";
import { useHome } from "@/hooks/use-home";
import { HomeProjectSwitcher } from "@/components/home/project-switcher";
import { DueSection, splitDue } from "@/components/home/due-section";
import { ActivityFeed } from "@/components/home/activity-feed";
import { Skeleton } from "@/components/ui/skeleton";

export function HomeView() {
  const { data, isLoading, error, refetch } = useHome();
  // Pure: the snapshot time comes from the server, so render never calls
  // Date.now. A 30-second-old reference is fine for day buckets.
  const now = data ? Date.parse(data.generatedAt) : 0;
  const due = React.useMemo(() => data?.due ?? [], [data]);
  const dueCounts = React.useMemo(() => {
    const { overdue, today } = splitDue(due, now);
    const counts = new Map<string, number>();
    for (const item of [...overdue, ...today]) {
      counts.set(item.projectId, (counts.get(item.projectId) ?? 0) + 1);
    }
    return counts;
  }, [due, now]);
  const dueTotal = [...dueCounts.values()].reduce((sum, n) => sum + n, 0);
  const projectCount = data?.projects.length ?? 0;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-background text-foreground">
      <header className="flex flex-shrink-0 items-center gap-[12px] border-b border-border bg-[var(--surface)] p-[14px_16px] pt-[calc(env(safe-area-inset-top)+14px)] sm:px-6 sm:py-4 sm:pt-[calc(env(safe-area-inset-top)+16px)]">
        <div
          className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center rounded-[10px] text-brand-ink"
          style={{ background: "var(--brand)", boxShadow: "0 2px 8px -2px var(--brand)" }}
        >
          <Icon name="logo" size={19} />
        </div>
        <div className="min-w-0 flex-1 leading-[1.15]">
          <div className="flex items-baseline gap-2">
            <span className="text-[16px] font-[680] tracking-[-.01em]">bds</span>
            <span className="text-[11px] font-[650] uppercase tracking-[.06em] text-[var(--text-3)]">
              Home
            </span>
          </div>
          <div className="mt-0.5 hidden truncate text-[11.5px] text-[var(--text-3)] sm:block">
            Due beads and recent activity across every project
          </div>
        </div>
        {dueTotal > 0 && (
          <span className="hidden h-[26px] flex-shrink-0 items-center rounded-full bg-[var(--brand-weak)] px-2.5 text-[11.5px] font-[650] text-[var(--brand)] sm:inline-flex">
            {dueTotal} due
          </span>
        )}
        <HomeProjectSwitcher dueCounts={dueCounts} projectCount={projectCount} />
      </header>

      <main className="mx-auto w-full max-w-[1000px] flex-1 px-4 pb-[calc(28px+env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:pt-6">
        {error && !data ? (
          <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
            <AlertTriangle size={22} className="text-[#d97706]" />
            <p className="text-[13px] font-[600] text-[var(--text-2)]">
              Could not load the dashboard
            </p>
            <p className="max-w-[420px] text-[12px] text-[var(--text-3)]">
              {(error as Error).message}
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-1 flex h-9 items-center rounded-lg bg-[var(--brand)] px-3.5 text-[12.5px] font-[600] text-brand-ink hover:opacity-90"
            >
              Try again
            </button>
          </div>
        ) : isLoading && !data ? (
          <HomeSkeleton />
        ) : projectCount === 0 ? (
          <NoProjects />
        ) : (
          <div className="flex flex-col gap-8">
            {data && data.errors.length > 0 && (
              <div className="rounded-[10px] border border-[#d97706]/30 bg-[#d97706]/10 px-3 py-2 text-[12px] text-[#b45309] dark:text-[#fbbf24]">
                Could not read {data.errors.map((e) => e.projectName).join(", ")}. The rest
                of the dashboard is up to date.
              </div>
            )}
            <DueSection due={due} now={now} />
            <ActivityFeed
              activity={data?.activity ?? []}
              projectCount={projectCount}
              now={now}
            />
          </div>
        )}
      </main>
    </div>
  );
}

function NoProjects() {
  return (
    <div className="rounded-[14px] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
      <p className="text-[13px] font-[600] text-[var(--text-2)]">No projects yet</p>
      <p className="mt-1 text-[12px] text-[var(--text-3)]">
        Open Projects and choose Add project to get started.
      </p>
    </div>
  );
}

function HomeSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <Skeleton className="mb-3 h-4 w-24" />
        <Skeleton className="h-[132px] w-full rounded-[14px]" />
      </div>
      <div>
        <Skeleton className="mb-3 h-4 w-24" />
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-[56px] w-full rounded-[10px]" />
          ))}
        </div>
      </div>
    </div>
  );
}
