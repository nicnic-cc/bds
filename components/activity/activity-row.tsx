"use client";
import Link from "next/link";
import {
  Archive,
  ArrowLeftRight,
  Ban,
  Check,
  CircleDot,
  Flag,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  type LucideIcon,
} from "lucide-react";
import { OriginBadge } from "@/components/board/bead-card";
import { avatarColor, fmtStamp, fmtStampTitle, initials, type TimeFormat } from "@/lib/beads-view";
import { cn } from "@/lib/utils";
import type { ActivityItem } from "@/lib/api-client";
import type { ActivityKind } from "@/lib/schema";

const ACTION_META: Record<ActivityKind, { icon: LucideIcon; className: string }> = {
  created: { icon: Plus, className: "text-[var(--brand)]" },
  closed: { icon: Check, className: "text-[#16a34a] dark:text-[#4ade80]" },
  commented: { icon: MessageSquare, className: "text-[#0284c7] dark:text-[#38bdf8]" },
  claimed: { icon: Play, className: "text-[#d97706] dark:text-[#fbbf24]" },
  blocked: { icon: Ban, className: "text-[#dc2626] dark:text-[#f87171]" },
  deferred: { icon: Archive, className: "text-[#64748b] dark:text-[#94a3b8]" },
  ready: { icon: CircleDot, className: "text-[var(--brand)]" },
  priority: { icon: Flag, className: "text-[#ea580c] dark:text-[#fb923c]" },
  updated: { icon: Pencil, className: "text-[#64748b] dark:text-[#94a3b8]" },
  status: { icon: ArrowLeftRight, className: "text-[#64748b] dark:text-[#94a3b8]" },
};

export function ActivityRow({
  item,
  projectName,
  timeFormat = "relative",
  selected = false,
  href,
  onOpen,
  onFocus,
}: {
  item: ActivityItem;
  /** Project label on the merged home feed. */
  projectName?: string;
  timeFormat?: TimeFormat;
  /** Highlights the row in the per-project feed. */
  selected?: boolean;
  /** Renders a link when set, otherwise a button that calls onOpen. */
  href?: string;
  onOpen?: () => void;
  onFocus?: () => void;
}) {
  const meta = ACTION_META[item.actionKind] ?? ACTION_META.status;
  const Icon = meta.icon;
  const className = cn(
    "group flex min-h-[56px] w-full items-start gap-3 rounded-[10px] px-3 py-[10px] text-left hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)]",
    selected && "ring-2 ring-inset ring-[var(--brand)]",
  );

  const content = (
    <>
      <span
        className="mt-[1px] flex h-[26px] w-[26px] flex-shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
        style={{ background: avatarColor(item.actor) }}
      >
        {initials(item.actor)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-[6px] gap-y-1 text-[13px]">
          <span className="font-semibold">{item.actor}</span>
          <OriginBadge
            origin={item.origin}
            title={item.origin === "human" ? "Human" : "Agent"}
          />
          <span className="inline-flex items-center gap-[5px] font-[550] text-[var(--text-2)]">
            <Icon size={13} className={meta.className} aria-hidden="true" />
            {item.action}
          </span>
        </div>
        <div className="mt-0.5 truncate text-[12.5px] text-[var(--text-2)]">{item.title}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-3)]">
          {projectName && (
            <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 font-[600] text-[var(--text-2)] group-hover:bg-[var(--surface-3)]">
              {projectName}
            </span>
          )}
          <span className="font-mono">{item.issueId}</span>
        </div>
      </div>
      <span
        title={fmtStampTitle(item.at, timeFormat)}
        className="flex-shrink-0 whitespace-nowrap text-[11px] text-[var(--text-3)]"
      >
        {fmtStamp(item.at, timeFormat)}
      </span>
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        data-keyboard-bead-id={item.issueId}
        aria-current={selected ? "true" : undefined}
        onFocus={onFocus}
        className={className}
      >
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      data-keyboard-bead-id={item.issueId}
      aria-current={selected ? "true" : undefined}
      onFocus={onFocus}
      onClick={onOpen}
      className={className}
    >
      {content}
    </button>
  );
}
