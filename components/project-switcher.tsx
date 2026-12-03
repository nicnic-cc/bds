"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Plus, LayoutGrid, ChevronsUpDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useProjects } from "@/hooks/use-projects";
import { FolderBrowserModal } from "@/components/folder-browser-modal";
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
  const { data } = useProjects();
  const [addOpen, setAddOpen] = React.useState(false);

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
      style={{
        background: "#22c55e",
        boxShadow: `0 0 0 3px #22c55e22`,
      }}
    />
  );

  return (
    <>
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
            "w-[210px]",
            mobile &&
              "w-[230px] [&_[data-slot=dropdown-menu-item]]:py-2 [&_[data-slot=dropdown-menu-item]]:text-[15px]",
          )}
        >
          {projects.map((p) => (
            <DropdownMenuItem key={p.id} onClick={() => { onNavigate?.(); router.push(`/p/${p.id}`); }}>
              <span
                className="h-[6px] w-[6px] flex-shrink-0 rounded-full"
                style={{ background: p.hasBeads ? "#22c55e" : "#ef4444" }}
              />
              <span className="flex-1 truncate">{p.name}</span>
              {p.id === projectId && <Check size={14} />}
            </DropdownMenuItem>
          ))}

          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setAddOpen(true)}>
            <Plus size={14} />
            <span>Add project…</span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => { onNavigate?.(); router.push("/"); }}>
            <LayoutGrid size={14} />
            <span>All projects</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <FolderBrowserModal open={addOpen} onOpenChange={setAddOpen} />
    </>
  );
}
