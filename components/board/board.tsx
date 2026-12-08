"use client";
import * as React from "react";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCorners,
  pointerWithin,
  DragOverlay,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { Icon } from "@/components/icons";
import { useApp } from "@/components/app-context";
import { useSetStatus } from "@/hooks/use-beads";
import { useOrder, useSetOrder } from "@/hooks/use-order";
import { useBoardPrefs } from "@/hooks/use-board-prefs";
import { useUrlFilters } from "@/hooks/use-url-filters";
import { useUrlState } from "@/hooks/use-url-state";
import { isBlocked, childrenCountMap } from "@/lib/beads-view";
import { FilterBar, FilterSearch } from "@/components/filter-bar";
import { ViewHeader } from "@/components/view-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { matchesFilters, labelOptionsFrom, assigneeOptionsFrom } from "@/lib/filters";
import {
  BOARD_COLUMNS as COLUMNS,
  sortBoardCards,
  mergeVisibleOrder,
  insertIntoColumnOrder,
  type BoardSortMode,
} from "@/lib/board-columns";
import { BeadCardOverlay } from "./bead-card";
import { Column } from "./column";
import type { Bead } from "@/lib/schema";

const SORT_OPTIONS = [
  { value: "priority", label: "Priority" },
  { value: "updated", label: "Recently updated" },
  { value: "manual", label: "Manual" },
];

const DONE_WINDOW_OPTIONS = [
  { value: "", label: "All time" },
  { value: "7", label: "Last 7 days" },
  { value: "28", label: "Last 4 weeks" },
  { value: "90", label: "Last 3 months" },
  { value: "365", label: "Last 12 months" },
];

// Whatever is under the pointer wins. pointerWithin sorts its hits by the average distance
// from the pointer to each rect's corners, so a card beats the much taller column that
// contains it, and empty space low in a short column stays a valid target. closestCorners
// alone can prefer a card in a long neighboring column whose corners sit nearer the
// dragged card's. It remains the fallback when the pointer is between columns.
const pointerFirstCollision: CollisionDetection = (args) => {
  const underPointer = pointerWithin(args);
  return underPointer.length > 0 ? underPointer : closestCorners(args);
};

/**
 * The insertion slot for a dragged card's centre in a column: the first card
 * whose midpoint is below it, or the end. Using the centre means any point over
 * a card's upper half inserts before it, which is far easier to hit than a
 * 10px gap and matches the line the column draws.
 */
function slotAtPointer(columnId: string, centerY: number): number {
  const cards = document.querySelectorAll<HTMLElement>(
    `[data-column-id="${columnId}"] [data-keyboard-bead-id]`,
  );
  for (let index = 0; index < cards.length; index++) {
    const rect = cards[index].getBoundingClientRect();
    if (centerY < rect.top + rect.height / 2) return index;
  }
  return cards.length;
}

export function Board() {
  const { beads, index, humanAllowlist, openCreate, loading, projectId, readOnly, meta } = useApp();
  const setStatus = useSetStatus();
  const { data: orderData } = useOrder(projectId);
  const setOrder = useSetOrder(projectId);
  const { prefs: boardPrefs, setPrefs: setBoardPrefs } = useBoardPrefs();
  const orders = React.useMemo(() => orderData?.orders ?? {}, [orderData]);
  const { filters, setFilters, showArchived, setShowArchived, clearFilters } =
    useUrlFilters();
  const [searchOpen, setSearchOpen] = React.useState(false);
  const { searchParams, updateUrl } = useUrlState();
  // Derived from ALL beads (not the filtered set) so selecting one label
  // doesn't make the remaining options vanish from the dropdown.
  const archiveLabel = meta?.archiveLabel ?? "archived";
  const labelOptions = React.useMemo(
    () => labelOptionsFrom(beads, archiveLabel),
    [beads, archiveLabel],
  );
  const assigneeOptions = React.useMemo(() => assigneeOptionsFrom(beads), [beads]);
  // One pass over all beads, not childrenOf() per card — that would be O(n^2)
  // on a large board.
  const childCounts = React.useMemo(() => childrenCountMap(beads), [beads]);
  // Time-window filter for the Done column: null = all, else "closed within N days".
  const doneParam = Number(searchParams.get("done"));
  const doneWindow = [7, 28, 90, 365].includes(doneParam) ? doneParam : null;
  const setDoneWindow = React.useCallback(
    (days: number | null) => {
      updateUrl((params) => {
        if (days === null) params.delete("done");
        else params.set("done", String(days));
      });
    },
    [updateUrl],
  );
  // Mount-time "now" for the window cutoff — captured once (day-granular, so it
  // needn't tick) and kept out of render to satisfy the no-impure-call rule.
  const [now] = React.useState(() => Date.now());

  // A touch swipes to scroll the board, so it may not start a drag straight away. On
  // touch, the drag waits 250 ms (and gives up past 8 px of travel), which leaves the
  // browser free to scroll; a mouse still drags after 5 px, since it has no scroll
  // gesture to protect.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  // The card being dragged and the column under the pointer. The card renders in a
  // DragOverlay so it can travel across columns; in place it is confined to (and
  // clipped by) its own column's list.
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const [overColumnId, setOverColumnId] = React.useState<string | null>(null);
  const [insertion, setInsertion] = React.useState<{ columnId: string; slot: number } | null>(null);

  const matchFilters = React.useCallback(
    (b: Bead) => {
      if (b.issue_type === "epic") return false;
      if (!showArchived && (b.labels ?? []).includes(archiveLabel)) return false;
      return matchesFilters(b, filters, humanAllowlist);
    },
    [filters, showArchived, humanAllowlist, archiveLabel],
  );

  const visible = React.useMemo(() => beads.filter(matchFilters), [beads, matchFilters]);
  const columns = React.useMemo(
    () =>
      COLUMNS.map((c) => {
        let cards = visible.filter((b) => c.test(b, isBlocked(b, index)));
        // Done column: optionally keep only beads closed within the chosen window.
        if (c.id === "done" && doneWindow !== null) {
          const cutoff = now - doneWindow * 86_400_000;
          cards = cards.filter((b) => {
            const t = Date.parse(b.closed_at || b.updated_at || "");
            return Number.isFinite(t) && t >= cutoff;
          });
        }
        return {
          col: c,
          cards: sortBoardCards(cards, boardPrefs.sortMode, orders[c.id]),
        };
      }),
    [visible, index, orders, boardPrefs.sortMode, doneWindow, now],
  );

  // Hide the Blocked column when it's empty, unless the user pinned it to always
  // show (bead mo3). Drag logic below still uses the full `columns` set; a hidden
  // Blocked column has zero cards, so nothing is ever dropped into or out of it.
  const shownColumns = React.useMemo(
    () =>
      columns.filter(({ col, cards }) => {
        // Keep the board narrow: a column that is only ever a status target
        // (Blocked, Pinned) appears once a card actually lives there.
        if (col.id === "blocked") return cards.length > 0 || boardPrefs.blockedColumn === "always";
        if (col.id === "pinned") return cards.length > 0;
        return true;
      }),
    [columns, boardPrefs.blockedColumn],
  );

  // Which column each visible bead currently sits in (drag targets resolve here).
  const colOfBead = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const { col, cards } of columns) for (const b of cards) m.set(b.id, col.id);
    return m;
  }, [columns]);

  // `over` is a column id (empty column space) or a bead id; gaps are positions,
  // not targets, so a column resolves from the card's own column.
  function columnUnder(overId: string | null): string | undefined {
    if (!overId) return undefined;
    return COLUMNS.some((c) => c.id === overId) ? overId : colOfBead.get(overId);
  }

  function endDrag() {
    setDraggingId(null);
    setOverColumnId(null);
    setInsertion(null);
  }

  function onDragStart(e: DragStartEvent) {
    setDraggingId(String(e.active.id));
  }

  function onDragOver(e: DragOverEvent) {
    setOverColumnId(columnUnder(e.over?.id ? String(e.over.id) : null) ?? null);
  }

  function onDragMove(e: DragMoveEvent) {
    if (boardPrefs.sortMode !== "manual") {
      setInsertion(null);
      return;
    }
    const activeId = String(e.active.id);
    const activeCol = colOfBead.get(activeId);
    const rect = e.active.rect.current.translated;
    if (!activeCol || !rect) {
      setInsertion(null);
      return;
    }
    const overCol = columnUnder(e.over?.id ? String(e.over.id) : null);
    if (!overCol) {
      setInsertion(null);
      return;
    }
    // A cross-column drop needs a droppable status column; Blocked takes none.
    if (overCol !== activeCol) {
      const target = COLUMNS.find((c) => c.id === overCol);
      if (!target?.droppable || !target.status) {
        setInsertion(null);
        return;
      }
    }
    // The slot is the same in either column: where the card's centre sits among
    // that column's visible cards.
    setInsertion({
      columnId: overCol,
      slot: slotAtPointer(overCol, rect.top + rect.height / 2),
    });
  }

  function onDragEnd(e: DragEndEvent) {
    endDrag();
    if (readOnly) return;
    const activeId = String(e.active.id);
    const overRaw = e.over?.id ? String(e.over.id) : null;
    if (!overRaw) return;

    const activeCol = colOfBead.get(activeId);
    if (!activeCol) return;

    const overCol = columnUnder(overRaw);
    if (!overCol) return;

    if (overCol !== activeCol) {
      // Cross-column → status change, and in manual mode place the card at the
      // slot the insertion line showed instead of letting priority decide.
      const target = COLUMNS.find((c) => c.id === overCol);
      if (!target || !target.droppable || !target.status) return;
      const bead = index.get(activeId);
      if (!bead || bead.status === target.status) return;
      if (boardPrefs.sortMode === "manual") {
        const rect = e.active.rect.current.translated;
        const slot =
          rect !== null
            ? slotAtPointer(overCol, rect.top + rect.height / 2)
            : insertion?.columnId === overCol
              ? insertion.slot
              : null;
        if (slot !== null) {
          const visibleTarget = (columns.find((c) => c.col.id === overCol)?.cards ?? [])
            .map((b) => b.id);
          setOrder.mutate({
            columnId: overCol,
            ids: insertIntoColumnOrder(orders[overCol] ?? [], visibleTarget, slot, activeId),
          });
        }
      }
      setStatus.mutate({ id: activeId, status: target.status });
      return;
    }

    if (boardPrefs.sortMode !== "manual") return;

    // Within-column → reorder + persist the manual order.
    const ids = (columns.find((c) => c.col.id === activeCol)?.cards ?? []).map((b) => b.id);
    const oldIndex = ids.indexOf(activeId);
    const rect = e.active.rect.current.translated;
    // The slot is a position in the list before the dragged card is removed, so
    // moving down needs one step less as an arrayMove target.
    const slot =
      rect !== null
        ? slotAtPointer(activeCol, rect.top + rect.height / 2)
        : insertion?.columnId === activeCol
          ? insertion.slot
          : null;
    if (slot === null) return;
    const newIndex = slot > oldIndex ? slot - 1 : slot;
    if (oldIndex === -1 || newIndex < 0 || oldIndex === newIndex) return;
    // Keep hidden beads' saved ranks instead of replacing the column with the
    // filtered set the user currently sees.
    const merged = mergeVisibleOrder(orders[activeCol] ?? [], arrayMove(ids, oldIndex, newIndex));
    setOrder.mutate({ columnId: activeCol, ids: merged });
  }

  const draggingBead = draggingId ? index.get(draggingId) : undefined;
  // Advertise only a column that a drop would actually move the card into.
  const sourceColumnId = draggingId ? colOfBead.get(draggingId) : undefined;
  const dropColumn = COLUMNS.find(
    (c) => c.id === overColumnId && c.id !== sourceColumnId && c.droppable && c.status &&
      draggingBead?.status !== c.status,
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ViewHeader
        title="Board"
        titleHidden={searchOpen}
        subtitle={
          <>
            {visible.length} beads
            <span className="hidden md:inline">
              {" "}· live from <span className="font-mono">bd list</span>
            </span>
          </>
        }
        search={
          <FilterSearch
            value={filters.search}
            onChange={(v) => setFilters({ ...filters, search: v })}
            open={searchOpen}
            onOpenChange={setSearchOpen}
          />
        }
        actions={
          <>
            <Select
              items={SORT_OPTIONS}
              value={boardPrefs.sortMode}
              onValueChange={(value) =>
                value &&
                setBoardPrefs({
                  ...boardPrefs,
                  sortMode: value as BoardSortMode,
                })
              }
            >
              <SelectTrigger
                aria-label="Sort board cards"
                title={
                  boardPrefs.sortMode === "manual"
                    ? "Drag to reorder cards or move them between status columns"
                    : "Drag between status columns; choose Manual to reorder within a column"
                }
                className={`h-9 flex-shrink-0 gap-[7px] rounded-[9px] px-[10px] text-[12.5px] font-medium text-[var(--text-2)] ${searchOpen ? "max-md:hidden" : ""}`}
              >
                <span>Sort</span>
                <SelectValue className="font-semibold text-[var(--text)]" />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {!readOnly && (
              <button
                onClick={() => openCreate()}
                aria-label="New bead"
                title="New bead"
                className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-[9px] text-brand-ink ${searchOpen ? "max-md:hidden" : ""}`}
                style={{ background: "var(--brand)" }}
              >
                <Icon name="plus" size={15} />
              </button>
            )}
          </>
        }
        toolbar={
          <FilterBar
            filters={filters}
            onChange={setFilters}
            labelOptions={labelOptions}
            assigneeOptions={assigneeOptions}
            showArchived={showArchived}
            onShowArchived={setShowArchived}
            onClearAllAction={clearFilters}
          />
        }
      />

      <div className="bd-scroll min-h-0 flex-1 overflow-x-auto overflow-y-hidden px-[22px] pt-[18px]">
        {loading && beads.length === 0 ? (
          <div className="text-[13px] text-[var(--text-3)]">Loading beads…</div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={pointerFirstCollision}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
            onDragCancel={endDrag}
          >
            <div className="flex h-full min-h-0 gap-4">
              {shownColumns.map(({ col, cards }) => (
                <Column
                  key={col.id}
                  col={col}
                  cards={cards}
                  childCounts={childCounts}
                  dropTarget={dropColumn?.id === col.id}
                  insertionSlot={insertion?.columnId === col.id ? insertion.slot : null}
                  control={
                    col.id === "done" ? (
                      <Select
                        items={DONE_WINDOW_OPTIONS}
                        value={doneWindow === null ? "" : String(doneWindow)}
                        onValueChange={(value) =>
                          setDoneWindow(value === "" || value === null ? null : Number(value))
                        }
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="Closed bead window"
                          title="Show only beads closed within this window"
                          className="h-[26px] rounded-[7px] px-[7px] py-0 text-[11px] text-[var(--text-2)]"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="start">
                          {DONE_WINDOW_OPTIONS.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : undefined
                  }
                />
              ))}
            </div>
            {/* No drop animation: a cross-column drop has already moved the card, so
                animating the preview toward its old slot would read as a failed move. */}
            <DragOverlay dropAnimation={null}>
              {draggingBead ? (
                <BeadCardOverlay bead={draggingBead} childCount={childCounts.get(draggingBead.id) ?? 0} />
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>
    </div>
  );
}
