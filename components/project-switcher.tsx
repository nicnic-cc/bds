"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronsUpDown, RefreshCw } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useProjects } from "@/hooks/use-projects";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export function ProjectSwitcher({
  projectId,
  live,
  mobile = false,
  onNavigate,
}: {
  projectId: string;
  /** Whether the SSE change stream is connected. */
  live?: boolean;
  /** Render larger type for the mobile navigation Sheet. */
  mobile?: boolean;
  /** Allows a containing mobile navigation Sheet to close after routing. */
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const { data } = useProjects();
  const [refreshing, setRefreshing] = React.useState(false);

  const projects = data?.projects ?? [];
  const current = projects.find((p) => p.id === projectId);
  const currentName = current?.name ?? projectId;

  const isLive = !!live;
  const dot = (
    <span
      title={isLive ? "Live — changes stream in instantly" : undefined}
      className={
        "h-[7px] w-[7px] flex-shrink-0 rounded-full" + (isLive ? " animate-pulse" : "")
      }
      style={{ background: "#22c55e" }}
    />
  );

  const refresh = async () => {
    setRefreshing(true);
    try {
      await api.projects.refresh();
      await qc.invalidateQueries({ queryKey: ["projects"] });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Select project, current project ${currentName}`}
        className="mb-[6px] flex w-full items-center gap-[9px] rounded-[10px] border border-border bg-[var(--surface-2)] px-[11px] py-[9px] text-left hover:bg-[var(--surface-3)] focus:outline-none"
      >
        {dot}
        <div className="min-w-0 flex-1 leading-[1.15]">
          <div className={cn("truncate text-[13px] font-[600] text-[var(--text)]", mobile && "text-[14px]")}>{currentName}</div>
          <div className={cn("text-[10.5px] text-[var(--text-3)]", mobile && "text-[11.5px]")}>
            {isLive ? "bd · live" : "bd · project"}
          </div>
        </div>
        <ChevronsUpDown size={14} className="flex-shrink-0 text-[var(--text-3)]" />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        className={cn(
          "w-[240px]",
          mobile &&
            "w-[260px] [&_[data-slot=dropdown-menu-item]]:py-2 [&_[data-slot=dropdown-menu-item]]:text-[15px]",
        )}
      >
        {projects.map((p) => (
          <DropdownMenuItem
            key={p.id}
            onClick={() => {
              onNavigate?.();
              router.push(`/p/${encodeURIComponent(p.id)}`);
            }}
          >
            <span
              className="h-[6px] w-[6px] flex-shrink-0 rounded-full"
              style={{ background: p.healthy ? "#22c55e" : "#ef4444" }}
            />
            <span className="flex-1 truncate">{p.name}</span>
            {p.id === projectId && <Check size={14} />}
          </DropdownMenuItem>
        ))}
        {projects.length === 0 && (
          <div className="px-2 py-2 text-[12px] text-[var(--text-3)]">
            No projects discovered.
          </div>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={refreshing} onClick={() => void refresh()}>
          <RefreshCw size={14} className={refreshing ? "animate-spin" : undefined} />
          <span>Refresh</span>
        </DropdownMenuItem>
        <div className="px-2 pb-1.5 pt-1 text-[10.5px] leading-snug text-[var(--text-3)]">
          Projects are databases on the Dolt server. Create one with{" "}
          <span className="font-mono">bd init --server</span>.
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
