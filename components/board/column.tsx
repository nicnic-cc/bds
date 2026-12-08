"use client";
import * as React from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import type { Bead } from "@/lib/schema";
import { BeadCard } from "./bead-card";
import { cn } from "@/lib/utils";

/** The brand line that shows where a dragged card will land. */
function InsertionLine({ className }: { className: string }) {
  return (
    <div
      aria-hidden
      className={cn("pointer-events-none absolute inset-x-2 h-[2px] rounded bg-[var(--brand)]", className)}
    />
  );
}

export interface ColumnDef {
  id: string;
  name: string;
  color: string;
  cmd: string;
  droppable: boolean;
}

export function Column({
  col,
  cards,
  childCounts,
  control,
  dropTarget = false,
  insertionSlot = null,
}: {
  col: ColumnDef;
  cards: Bead[];
  /** id -> number of parent-child children, computed once by the board. */
  childCounts?: Map<string, number>;
  control?: React.ReactNode;
  /**
   * True while dropping the dragged card here would move it into this column. The
   * board decides, so hovering one of this column's cards counts, not just empty space.
   */
  dropTarget?: boolean;
  /** Where a within-column drag would insert, in card positions (0..cards.length). */
  insertionSlot?: number | null;
}) {
  const { setNodeRef } = useDroppable({ id: col.id, disabled: !col.droppable });

  return (
    <section className="flex min-h-0 min-w-[296px] flex-1 flex-col">
      <div className="flex flex-shrink-0 items-center gap-2 px-1 pb-3">
        <span className="h-[9px] w-[9px] rounded-[3px]" style={{ background: col.color }} />
        <span className="text-[13px] font-semibold tracking-[-.005em]">{col.name}</span>
        <span className="rounded-full border border-border bg-[var(--surface-2)] px-2 py-px font-mono text-[11.5px] text-[var(--text-3)]">
          {cards.length}
        </span>
        <span className="flex-1" />
        {control ?? <span className="font-mono text-[10.5px] text-[var(--text-3)]">{col.cmd}</span>}
      </div>

      {/* The radius and highlight sit on a wrapper, not the scroll port. A radius on
          the scroll port clips a partly scrolled card's corner to a larger arc. */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col rounded-xl transition-[background,outline]",
          dropTarget
            ? "bg-[var(--brand-weak)] outline-2 outline-dashed outline-[var(--brand)] -outline-offset-2"
            : "outline-2 outline-transparent",
        )}
      >
        <div
          ref={setNodeRef}
          data-column-id={col.id}
          className="bd-scroll flex min-h-0 flex-1 flex-col gap-[10px] overflow-y-auto overflow-x-hidden p-[4px_4px_14px] pb-[calc(14px+env(safe-area-inset-bottom))]"
        >
          {/* No sortable transform during a drag: cards must not shift under the
              pointer, or the insertion line and the card rects it is measured
              from disagree. The line is the preview instead. */}
          <SortableContext items={cards.map((b) => b.id)} strategy={() => null}>
            {cards.map((b, index) => (
              <div key={b.id} className="relative">
                {insertionSlot === index && <InsertionLine className="-top-[6px]" />}
                <BeadCard bead={b} childCount={childCounts?.get(b.id) ?? 0} />
                {insertionSlot === cards.length && index === cards.length - 1 && (
                  <InsertionLine className="top-full mt-[4px]" />
                )}
              </div>
            ))}
          </SortableContext>
          {cards.length === 0 && insertionSlot === 0 && <InsertionLine className="top-0" />}
          {cards.length === 0 && (
            <div className="rounded-[11px] border-[1.5px] border-dashed border-border p-[22px_12px] text-center text-[12px] text-[var(--text-3)]">
              No beads
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
