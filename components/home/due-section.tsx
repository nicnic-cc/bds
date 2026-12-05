"use client";
import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { DueItem } from "@/lib/api-client";

const PRIORITY_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#94a3b8"];

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function startOfNextDay(t: number): number {
  const d = new Date(startOfDay(t));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** Split due rows by the viewer's local day. Future days are not due. */
export function splitDue(due: DueItem[], now: number) {
  const start = startOfDay(now);
  const end = startOfNextDay(now);
  const overdue: DueItem[] = [];
  const today: DueItem[] = [];
  for (const item of due) {
    const t = Date.parse(item.deferUntil);
    if (!Number.isFinite(t)) continue;
    if (t < start) overdue.push(item);
    else if (t < end) today.push(item);
  }
  const byDue = (a: DueItem, b: DueItem) =>
    Date.parse(a.deferUntil) - Date.parse(b.deferUntil);
  overdue.sort(byDue);
  today.sort(byDue);
  return { overdue, today };
}

function dueLabel(iso: string, overdue: boolean): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "due";
  const d = new Date(t);
  if (overdue) {
    return `since ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  }
  return `at ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
}

export function DueSection({ due, now }: { due: DueItem[]; now: number }) {
  const { overdue, today } = splitDue(due, now);
  const total = overdue.length + today.length;
  if (total === 0) return null;

  return (
    <section aria-labelledby="due-heading">
      <div className="mb-3 flex items-center gap-2">
        <h2
          id="due-heading"
          className="text-[12px] font-[650] uppercase tracking-[.05em] text-[var(--text-3)]"
        >
          Due
        </h2>
        <span className="rounded-full bg-[var(--brand-weak)] px-2 py-0.5 text-[10.5px] font-[650] text-[var(--brand)]">
          {total}
        </span>
      </div>
      <div className="overflow-hidden rounded-[14px] border border-border bg-[var(--surface)] shadow-[var(--shadow)]">
        {overdue.length > 0 && <DueGroup label="Overdue" items={overdue} overdue />}
        {today.length > 0 && <DueGroup label="Due today" items={today} overdue={false} />}
      </div>
    </section>
  );
}

function DueGroup({
  label,
  items,
  overdue,
}: {
  label: string;
  items: DueItem[];
  overdue: boolean;
}) {
  return (
    <div>
      <div className="border-b border-border bg-[var(--surface-2)]/60 px-4 py-2 text-[10.5px] font-[650] uppercase tracking-[.05em] text-[var(--text-3)]">
        {label}
      </div>
      <ul>
        {items.map((item) => (
          <li
            key={`${item.projectId}-${item.id}`}
            className="border-b border-border last:border-b-0"
          >
            <Link
              href={`/p/${encodeURIComponent(item.projectId)}?bead=${encodeURIComponent(item.id)}`}
              className="flex min-h-[54px] items-center gap-3 px-4 py-3 hover:bg-[var(--surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)]"
            >
              <span
                className="h-[7px] w-[7px] flex-shrink-0 rounded-full"
                style={{ background: PRIORITY_COLORS[item.priority] ?? PRIORITY_COLORS[4] }}
                title={`Priority ${item.priority}`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13.5px] font-[550] text-[var(--text)]">
                  {item.title}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-3)]">
                  <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 font-[600] text-[var(--text-2)]">
                    {item.projectName}
                  </span>
                  <span className="font-mono">{item.id}</span>
                  <span className={overdue ? "text-[#d97706] dark:text-[#fbbf24]" : ""}>
                    {dueLabel(item.deferUntil, overdue)}
                  </span>
                </div>
              </div>
              <ChevronRight size={14} className="flex-shrink-0 text-[var(--text-3)]" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
