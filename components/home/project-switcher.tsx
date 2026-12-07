"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown, LayoutGrid, RefreshCw } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useProjects } from "@/hooks/use-projects";
import { homeKey } from "@/hooks/use-home";
import { api } from "@/lib/api-client";

export function HomeProjectSwitcher({
  dueCounts,
  projectCount,
}: {
  dueCounts: Map<string, number>;
  projectCount: number;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const { data } = useProjects();
  const [refreshing, setRefreshing] = React.useState(false);
  const projects = data?.projects ?? [];
  const count = projects.length || projectCount;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await api.projects.refresh();
      await qc.invalidateQueries({ queryKey: ["projects"] });
      await qc.invalidateQueries({ queryKey: homeKey });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Projects, ${count} total`}
        className="flex h-[40px] flex-shrink-0 items-center gap-2 rounded-[10px] border border-border bg-[var(--surface-2)] px-[11px] text-[12.5px] font-[600] text-[var(--text-2)] hover:bg-[var(--surface-3)] hover:text-[var(--text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
      >
        <LayoutGrid size={15} className="flex-shrink-0" />
        <span>Projects</span>
        <span className="font-mono text-[11px] font-[500] text-[var(--text-3)]">
          {count}
        </span>
        <ChevronsUpDown size={14} className="flex-shrink-0 text-[var(--text-3)]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[290px] max-w-[calc(100vw-32px)]">
        <DropdownMenuLabel className="px-2 py-1 text-[10.5px] font-[650] uppercase tracking-[.05em] text-[var(--text-3)]">
          Projects
        </DropdownMenuLabel>
        {projects.map((p) => {
          const due = dueCounts.get(p.id) ?? 0;
          return (
            <DropdownMenuItem
              key={p.id}
              onClick={() => router.push(`/p/${encodeURIComponent(p.id)}`)}
              className="min-h-[38px] gap-2 px-2 text-[13px]"
            >
              <span
                className="h-[6px] w-[6px] flex-shrink-0 rounded-full"
                style={{ background: p.healthy ? "#22c55e" : "#ef4444" }}
              />
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              {due > 0 && (
                <span className="rounded-full bg-[var(--brand-weak)] px-1.5 py-0.5 text-[10.5px] font-[650] text-[var(--brand)]">
                  {due}
                </span>
              )}
            </DropdownMenuItem>
          );
        })}
        {projects.length === 0 && (
          <div className="px-2 py-3 text-[12px] text-[var(--text-3)]">No projects discovered.</div>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={refreshing}
          onClick={() => void refresh()}
          className="min-h-[38px] gap-2 px-2 text-[13px]"
        >
          <RefreshCw size={14} className={refreshing ? "animate-spin" : undefined} />
          Refresh
        </DropdownMenuItem>
        <div className="px-2 pb-1.5 pt-1 text-[10.5px] leading-snug text-[var(--text-3)]">
          Projects are databases on the Dolt server. Create one with{" "}
          <span className="font-mono">bd init --server</span>.
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
