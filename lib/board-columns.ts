import type { Bead } from "./schema";
import { isBlocked } from "./beads-view";

/**
 * The board's column model — shared by the Board (Kanban) and List views so they
 * agree on which column a bead belongs to and the column ordering used for the
 * manual run-order. Column order here defines top-to-bottom order in the List.
 */
export interface BoardColumn {
  id: string;
  name: string;
  color: string;
  cmd: string;
  droppable: boolean;
  /** The bd status a drop into this column sets (undefined = not a real status). */
  status?: string;
  test: (b: Bead, blocked: boolean) => boolean;
}

export const BOARD_COLUMNS: BoardColumn[] = [
  { id: "backlog", name: "Backlog", color: "#64748b", cmd: "deferred", droppable: true, status: "deferred", test: (b) => b.status === "deferred" },
  // `pinned` is a real bd status (persistent, frozen category) with no column,
  // so cards in it were counted by the Board yet rendered nowhere.
  { id: "pinned", name: "Pinned", color: "#8b5cf6", cmd: "pinned", droppable: true, status: "pinned", test: (b) => b.status === "pinned" },
  { id: "ready", name: "Ready", color: "#3b82f6", cmd: "bd ready", droppable: true, status: "open", test: (b, blocked) => b.status === "open" && !blocked },
  { id: "in_progress", name: "In Progress", color: "#d97706", cmd: "in_progress", droppable: true, status: "in_progress", test: (b) => b.status === "in_progress" || b.status === "hooked" },
  { id: "blocked", name: "Blocked", color: "#ef4444", cmd: "bd blocked", droppable: false, test: (b, blocked) => blocked && b.status !== "deferred" && b.status !== "closed" },
  { id: "done", name: "Done", color: "#16a34a", cmd: "closed", droppable: true, status: "closed", test: (b) => b.status === "closed" },
];

export const COLUMN_ORDER: string[] = BOARD_COLUMNS.map((c) => c.id);

/** Which board column a bead belongs to (first matching test), or null. */
export function colOf(bead: Bead, index: Map<string, Bead>): string | null {
  const blocked = isBlocked(bead, index);
  for (const c of BOARD_COLUMNS) if (c.test(bead, blocked)) return c.id;
  return null;
}

export type BoardSortMode = "priority" | "updated" | "manual";

function updatedTime(card: Bead): number {
  const parsed = Date.parse(card.updated_at || card.created_at || "");
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function byUpdatedThenPriority(left: Bead, right: Bead): number {
  const updatedDiff = updatedTime(right) - updatedTime(left);
  return updatedDiff || left.priority - right.priority || left.id.localeCompare(right.id);
}

function byPriorityThenUpdated(first: Bead, second: Bead): number {
  return first.priority - second.priority || byUpdatedThenPriority(first, second);
}

/** Sort cards according to the board's explicit display mode. */
export function sortBoardCards(
  cards: Bead[], mode: BoardSortMode, order?: string[],
): Bead[] {
  const rank = new Map((order ?? []).map((id, i) => [id, i]));

  return [...cards].sort((cardA, cardB) => {
    if (mode === "updated") return byUpdatedThenPriority(cardA, cardB);
    if (mode === "priority") return byPriorityThenUpdated(cardA, cardB);

    const rankA = rank.get(cardA.id) ?? Number.POSITIVE_INFINITY;
    const rankB = rank.get(cardB.id) ?? Number.POSITIVE_INFINITY;
    if (rankA !== rankB) return rankA - rankB;
    return cardA.priority - cardB.priority;
  });
}

/** Preserve saved manual order, falling back to priority for unranked cards. */
export function sortByOrder(cards: Bead[], order?: string[]): Bead[] {
  return sortBoardCards(cards, "manual", order);
}

/**
 * Fold a reorder of the visible cards back into the saved column order, so a
 * filtered board keeps hidden beads at their saved ranks instead of dropping
 * them. Visible ids are written into the saved slots in their new sequence, then
 * any id the saved order did not know is appended.
 */
export function mergeVisibleOrder(saved: string[], nextVisible: string[]): string[] {
  const visible = new Set(nextVisible);
  const emitted = new Set<string>();
  const seenSaved = new Set<string>();
  const merged: string[] = [];
  const takeNext = (): string | undefined => {
    for (const id of nextVisible) {
      if (!emitted.has(id)) return id;
    }
    return undefined;
  };

  for (const id of saved) {
    if (seenSaved.has(id)) continue;
    seenSaved.add(id);
    if (visible.has(id)) {
      // A visible slot is filled by the next card in the new visible order, not
      // by the id that used to occupy it (which may have moved elsewhere).
      const next = takeNext();
      if (next === undefined) continue;
      merged.push(next);
      emitted.add(next);
    } else {
      merged.push(id);
      emitted.add(id);
    }
  }
  for (const id of nextVisible) {
    if (emitted.has(id)) continue;
    merged.push(id);
    emitted.add(id);
  }
  return merged;
}

/**
 * Put a bead into another column's saved order at a visible insertion slot.
 * Visible neighbours decide the spot: the id goes before the card at the slot,
 * or at the end past the last visible card. Hidden beads keep their saved ranks.
 */
export function insertIntoColumnOrder(
  saved: string[],
  visibleIds: string[],
  slot: number,
  id: string,
): string[] {
  const base: string[] = [];
  const push = (value: string) => {
    if (value !== id && !base.includes(value)) base.push(value);
  };
  for (const savedId of saved) push(savedId);
  for (const visibleId of visibleIds) push(visibleId);

  if (visibleIds.length === 0 || slot >= visibleIds.length) {
    base.push(id);
    return base;
  }
  const at = base.indexOf(visibleIds[Math.max(0, slot)]);
  base.splice(at === -1 ? base.length : at, 0, id);
  return base;
}
