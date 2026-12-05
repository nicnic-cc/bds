import "server-only";
import fs from "node:fs";
import path from "node:path";
import type { ActivityKind, Bead } from "./schema";
import { originOf, type Origin } from "./attribution";

/**
 * Reader for beads' append-only interaction log
 * (`<repo>/.beads/interactions.jsonl`) plus helpers that turn it — together with
 * the bead list — into a human-readable activity feed.
 *
 * The SSE stream (app/api/p/[projectId]/beads/stream) is signal-only, so feeds
 * are built by re-reading this log on each change ping. Shared by the activity
 * feed (Mission Control) and Insights.
 */

export interface RawInteraction {
  id?: string;
  kind?: string;
  created_at?: string;
  actor?: string;
  issue_id?: string;
  extra?: { field?: string; old_value?: string; new_value?: string };
}

export interface ActivityItem {
  id: string;
  issueId: string;
  title: string;
  actor: string;
  origin: Origin;
  /** Verb phrase, e.g. "closed", "claimed · In Progress", "commented". */
  action: string;
  /** Machine-readable action kind, for the feed's icon. */
  actionKind: ActivityKind;
  /** Optional secondary text (comment snippet, priority label). */
  detail?: string;
  at: string;
}

/** Read & parse the interactions log. Missing/unreadable file → []. */
export function readInteractions(repoPath: string): RawInteraction[] {
  const file = path.join(repoPath, ".beads", "interactions.jsonl");
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out: RawInteraction[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      out.push(JSON.parse(t) as RawInteraction);
    } catch {
      /* skip a malformed line rather than failing the whole feed */
    }
  }
  return out;
}

const PRIORITY_LABELS = ["Critical", "High", "Medium", "Low", "Backlog"];

function statusChange(v?: string): { action: string; actionKind: ActivityKind } {
  switch (v) {
    case "in_progress":
      return { action: "claimed · In Progress", actionKind: "claimed" };
    case "closed":
      return { action: "closed", actionKind: "closed" };
    case "blocked":
      return { action: "marked Blocked", actionKind: "blocked" };
    case "deferred":
      return { action: "moved to Backlog", actionKind: "deferred" };
    case "open":
      return { action: "moved to Ready", actionKind: "ready" };
    default:
      return { action: `set status → ${v ?? "?"}`, actionKind: "status" };
  }
}

function mapFieldChange(ev: RawInteraction, title: string, origin: Origin): ActivityItem | null {
  const field = ev.extra?.field;
  let action: string;
  let actionKind: ActivityKind = "updated";
  let detail: string | undefined;
  if (field === "status") {
    const change = statusChange(ev.extra?.new_value);
    action = change.action;
    actionKind = change.actionKind;
  } else if (field === "priority") {
    const p = Number(ev.extra?.new_value);
    action = `changed priority → P${Number.isFinite(p) ? p : "?"}`;
    actionKind = "priority";
    if (Number.isFinite(p) && PRIORITY_LABELS[p]) detail = PRIORITY_LABELS[p];
  } else if (field) {
    action = `updated ${field}`;
  } else {
    return null;
  }
  return {
    id: ev.id ?? `${ev.issue_id}-${ev.created_at}`,
    issueId: ev.issue_id ?? "",
    title,
    actor: ev.actor ?? "unknown",
    origin,
    action,
    actionKind,
    detail,
    at: ev.created_at ?? "",
  };
}

/**
 * Build a newest-first activity feed. Status/priority transitions come from
 * interactions.jsonl; creations and comments come from the beads themselves
 * (the log does not record them). When there are no interaction events, status
 * changes are synthesized from bead timestamps so the feed is not empty.
 */
export function buildActivity(
  beads: Bead[],
  events: RawInteraction[],
  humanAllowlist: string[],
): ActivityItem[] {
  const byId = new Map(beads.map((b) => [b.id, b]));
  const items: ActivityItem[] = [];

  // 1. Transitions from the interaction log (field_change only).
  for (const ev of events) {
    if (ev.kind !== "field_change" || !ev.issue_id) continue;
    const b = byId.get(ev.issue_id);
    const item = mapFieldChange(ev, b?.title ?? ev.issue_id, originOf(ev.actor, humanAllowlist));
    if (item) items.push(item);
  }
  const hasEvents = items.length > 0;

  // 2. Creations + comments from the beads (+ closes when we have no log).
  for (const b of beads) {
    if (b.created_at) {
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

  // newest first
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return items;
}
