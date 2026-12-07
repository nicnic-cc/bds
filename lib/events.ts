import "server-only";
import type { ActivityKind, Bead } from "./schema";
import { originOf, type Origin } from "./attribution";
import { getDoltPool } from "./dolt";

/**
 * Reader for the database's `events` table plus the helpers that turn it, with
 * the bead list, into the activity feed. The table records every change bd
 * writes, so the feed no longer depends on the opt-in interactions.jsonl.
 *
 * A failed read returns [] so a project still renders: `buildActivity` then
 * falls back to bead timestamps.
 */

/** One row from `<database>.events`, normalized for the app. */
export interface BeadEvent {
  id: string;
  issueId: string;
  eventType: string;
  actor: string;
  oldValue: string | null;
  newValue: string | null;
  comment: string | null;
  /** ISO text. DATETIME columns arrive as a Date through mysql2, so normalize. */
  at: string;
}

export interface ActivityItem {
  id: string;
  issueId: string;
  title: string;
  actor: string;
  origin: Origin;
  /** Verb phrase, e.g. "closed", "claimed", "commented". */
  action: string;
  /** Machine-readable action kind, for the feed's icon. */
  actionKind: ActivityKind;
  /** Optional secondary text (comment snippet, priority label). */
  detail?: string;
  at: string;
}

const PRIORITY_LABELS = ["Critical", "High", "Medium", "Low", "Backlog"];

const LIMIT = 500;

interface EventRow {
  id?: unknown;
  issue_id?: unknown;
  event_type?: unknown;
  actor?: unknown;
  old_value?: unknown;
  new_value?: unknown;
  comment?: unknown;
  created_at?: unknown;
}

function quoteIdentifier(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function isoText(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : "";
}

function toBeadEvent(row: EventRow): BeadEvent {
  const issueId = text(row.issue_id);
  const at = isoText(row.created_at);
  return {
    id: text(row.id) || `${issueId}-${at}`,
    issueId,
    eventType: text(row.event_type),
    actor: text(row.actor),
    oldValue: nullableText(row.old_value),
    newValue: nullableText(row.new_value),
    comment: nullableText(row.comment),
    at,
  };
}

/** The newest events for one database. Any failure yields [] for the fallback. */
export async function readEvents(database: string): Promise<BeadEvent[]> {
  try {
    const pool = getDoltPool();
    const [rows] = await pool.query(
      `SELECT id, issue_id, event_type, actor, old_value, new_value, comment, created_at
       FROM ${quoteIdentifier(database)}.events
       ORDER BY created_at DESC
       LIMIT ${LIMIT}`,
    );
    return (rows as EventRow[]).map(toBeadEvent);
  } catch {
    return [];
  }
}

/**
 * `old_value` and `new_value` are JSON text for some event types and plain text
 * for others. Parse JSON when possible, else keep the raw string.
 */
export function parseEventValue(raw: string | null): unknown {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

function statusOf(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && "status" in value) {
    const status = (value as Record<string, unknown>).status;
    if (typeof status === "string" && status) return status;
  }
  return null;
}

/** The status an event moved a bead to, when its value carries one. */
export function eventStatus(event: BeadEvent): string | null {
  return statusOf(parseEventValue(event.newValue));
}

function statusLabel(status: string): string {
  switch (status) {
    case "in_progress":
      return "In Progress";
    case "open":
      return "Ready";
    case "deferred":
      return "Backlog";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
  }
}

function priorityOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value && typeof value === "object" && "priority" in value) {
    const parsed = Number((value as Record<string, unknown>).priority);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function changedField(value: unknown): string | null {
  if (Array.isArray(value)) return value.length ? String(value[0]) : null;
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)[0] ?? null;
  }
  return typeof value === "string" && value ? value : null;
}

function labelOf(event: BeadEvent): string {
  const value = parseEventValue(event.newValue);
  if (typeof value === "string") {
    const match = value.match(/label:\s*(.+)$/i);
    if (match) return match[1].trim();
    if (value.trim()) return value.trim();
  } else if (value && typeof value === "object" && "label" in value) {
    const label = (value as Record<string, unknown>).label;
    if (typeof label === "string" && label.trim()) return label.trim();
  }
  const match = event.comment?.match(/label:\s*(.+)$/i);
  return match ? match[1].trim() : "?";
}

function mapEvent(
  event: BeadEvent,
  title: string,
  origin: Origin,
): ActivityItem | null {
  const base = {
    id: event.id,
    issueId: event.issueId,
    title,
    actor: event.actor || "unknown",
    origin,
    at: event.at,
  };

  switch (event.eventType) {
    case "created":
      return { ...base, action: "created", actionKind: "created" };
    case "closed":
      return { ...base, action: "closed", actionKind: "closed" };
    case "reopened":
      return { ...base, action: "reopened", actionKind: "status" };
    case "claimed":
      return { ...base, action: "claimed", actionKind: "claimed" };
    case "status_changed": {
      const status = eventStatus(event);
      return {
        ...base,
        action: status ? statusLabel(status) : "changed status",
        actionKind: "status",
      };
    }
    case "priority_changed": {
      const priority = priorityOf(parseEventValue(event.newValue));
      const label = priority === null ? undefined : PRIORITY_LABELS[priority];
      return {
        ...base,
        action: "changed priority",
        actionKind: "priority",
        ...(label ? { detail: `P${priority} · ${label}` } : {}),
      };
    }
    case "updated": {
      const field = changedField(parseEventValue(event.newValue));
      return { ...base, action: field ? `updated ${field}` : "updated", actionKind: "updated" };
    }
    case "dependency_added":
      return { ...base, action: "added a dependency", actionKind: "updated" };
    case "label_added":
      return { ...base, action: `added label ${labelOf(event)}`, actionKind: "updated" };
    case "label_removed":
      return { ...base, action: `removed label ${labelOf(event)}`, actionKind: "updated" };
    default:
      return null;
  }
}

/**
 * Build a newest-first feed. Events carry creations, closes and the rest of the
 * history. Comments still come from the bead export, which includes them.
 *
 * When there are no mapped events (the query failed, or the project has none),
 * creations and closes are synthesized from bead timestamps so the feed is not
 * empty.
 */
export function buildActivity(
  beads: Bead[],
  events: BeadEvent[],
  humanAllowlist: string[],
): ActivityItem[] {
  const byId = new Map(beads.map((b) => [b.id, b]));
  const items: ActivityItem[] = [];

  for (const event of events) {
    const bead = byId.get(event.issueId);
    const item = mapEvent(
      event,
      bead?.title ?? event.issueId,
      originOf(event.actor, humanAllowlist),
    );
    if (item) items.push(item);
  }
  const hasEvents = items.length > 0;

  for (const b of beads) {
    if (!hasEvents && b.created_at) {
      items.push({
        id: `${b.id}-created`,
        issueId: b.id,
        title: b.title,
        actor: b.created_by || "unknown",
        origin: originOf(b.created_by, humanAllowlist),
        action: "created",
        actionKind: "created",
        at: b.created_at,
      });
    }
    (b.comments ?? []).forEach((c, i) => {
      if (!c.created_at) return;
      items.push({
        id: `${b.id}-comment-${i}`,
        issueId: b.id,
        title: b.title,
        actor: c.author || "unknown",
        origin: originOf(c.author, humanAllowlist),
        action: "commented",
        actionKind: "commented",
        detail: c.text?.slice(0, 120),
        at: c.created_at,
      });
    });
    if (!hasEvents && b.closed_at) {
      items.push({
        id: `${b.id}-closed`,
        issueId: b.id,
        title: b.title,
        actor: b.assignee || b.created_by || "unknown",
        origin: originOf(b.assignee || b.created_by, humanAllowlist),
        action: "closed",
        actionKind: "closed",
        at: b.closed_at,
      });
    }
  }

  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return items;
}
