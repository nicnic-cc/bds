"use client";
import * as React from "react";
import Link from "next/link";
import { House } from "lucide-react";
import { Icon } from "@/components/icons";
import { useApp, type View } from "@/components/app-context";
import { ProjectSwitcher } from "@/components/project-switcher";
import { initials, avatarColor, needsHuman, readyHumanGate } from "@/lib/beads-view";
import { BuildBadge } from "@/components/build-badge";
import { ResizeHandle } from "@/components/resize-handle";
import { useResizableWidth } from "@/hooks/use-resizable-width";
import { cn } from "@/lib/utils";
import { navViews } from "@/lib/views";

export function Sidebar({
  view,
  onView,
  projectId,
  live,
  mobile = false,
  onProjectNavigate,
}: {
  view: View;
  onView: (v: View) => void;
  projectId: string;
  live?: boolean;
  /** Render the same navigation inside the mobile Sheet. */
  mobile?: boolean;
  /** Close an owning mobile Sheet after project routing. */
  onProjectNavigate?: () => void;
}) {
  const { meta, beads, index } = useApp();
  const actor = meta?.humanActor ?? "you";
  const epicCount = beads.filter((b) => b.issue_type === "epic").length;
  // "Needs You" = agent-flagged beads (bd human) + ready human-approval gates.
  const needsYouCount =
    beads.filter(needsHuman).length + beads.filter((b) => readyHumanGate(b, index)).length;
  const { width, startResize } = useSidebarWidth();

  return (
    <aside
      style={mobile ? undefined : { width }}
      className={cn(
        mobile
          ? "flex h-full w-full min-w-0 flex-col overflow-y-auto border-0 bg-[var(--surface)] p-[18px_14px]"
          : "relative hidden flex-shrink-0 flex-col border-r border-border bg-[var(--surface)] px-[14px] pb-[18px] pt-[16px] md:flex",
      )}
    >
      {!mobile && <ResizeHandle label="Resize sidebar" onPointerDown={startResize} className="right-0" />}
      <Link
        href="/"
        onClick={onProjectNavigate}
        aria-label="Home"
        className="flex items-center gap-[10px] rounded-[9px] px-2 pb-[32px] pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
      >
        <div
          className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-[9px] text-brand-ink"
          style={{ background: "var(--brand)", boxShadow: "0 2px 8px -2px var(--brand)" }}
        >
          <Icon name="logo" size={17} />
        </div>
        <div className="text-sm font-[650] leading-[1.15] tracking-[-.01em]">
          bds
        </div>
      </Link>

      <ProjectSwitcher projectId={projectId} live={live} mobile={mobile} onNavigate={onProjectNavigate} />


      <nav className="flex flex-col gap-[2px]">
        <Link
          href="/"
          onClick={onProjectNavigate}
          className={cn(
            "flex w-full items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]",
            mobile && "py-2.5 text-[15px]",
          )}
        >
          <House size={17} className="flex-shrink-0" />
          <span className="flex-1">Home</span>
        </Link>
        {navViews().map((n) => {
          const active = view === n.key;
          return (
            <button
              key={n.key}
              onClick={() => onView(n.key)}
              className={cn(
                "flex w-full items-center gap-[10px] rounded-[9px] px-[10px] py-2 text-left text-[13.5px] transition-colors",
                mobile && "py-2.5 text-[15px]",
                active
                  ? "bg-[var(--brand-weak)] font-semibold text-[var(--brand)]"
                  : "font-medium text-[var(--text-2)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]",
              )}
            >
              <Icon name={n.icon} size={17} className="flex-shrink-0" />
              <span className="flex-1">{n.label}</span>
              {n.key === "epics" && epicCount > 0 && (
                <span className={cn("font-mono text-[11px] text-[var(--text-3)]", mobile && "text-[12px]")}>
                  {epicCount}
                </span>
              )}
              {n.key === "needsyou" && needsYouCount > 0 && (
                <span
                  className={cn(
                    "min-w-[18px] rounded-full px-[6px] py-px text-center text-[11px] font-semibold text-brand-ink",
                    mobile && "text-[12px]",
                  )}
                  style={{ background: "var(--brand)" }}
                >
                  {needsYouCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto flex flex-col gap-[10px]">
        <div className="flex items-center gap-2 px-1">
          <div
            className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
            style={{ background: avatarColor(actor) }}
          >
            {initials(actor)}
          </div>
          <div className="flex-1 leading-[1.15]">
            <div className={cn("text-[12.5px] font-[550]", mobile && "text-[14px]")}>{actor}</div>
            <div className={cn("text-[11px] text-[var(--text-3)]", mobile && "text-[12px]")}>human actor</div>
          </div>
        </div>

        <BuildBadge />
      </div>
    </aside>
  );
}

const DEFAULT_WIDTH = 228;

function subscribeNever() {
  return () => {};
}

function useSidebarWidth() {
  const { width, startResize } = useResizableWidth({
    storageKey: "bmus.width.sidebar",
    defaultWidth: DEFAULT_WIDTH,
    min: 180,
    max: 400,
    deltaFactor: 1,
  });
  // The sidebar renders on the server, which can't see the saved width, so
  // apply it only after hydration or React reports a markup mismatch.
  const hydrated = React.useSyncExternalStore(subscribeNever, () => true, () => false);
  return { width: hydrated ? width : DEFAULT_WIDTH, startResize };
}
