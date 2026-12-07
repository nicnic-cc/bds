import "server-only";
import { EventEmitter } from "node:events";
import { getDoltPool } from "./dolt";
import { parsePollSeconds } from "./env";
import { isValidProjectDatabase } from "./projects";

/**
 * Per-project database change feed.
 *
 * fs.watch cannot see writes made by other bd processes against the Dolt
 * server, so this watches a cheap fingerprint in the database instead. One
 * poller per project is shared by every SSE subscriber and stops when the last
 * one leaves. A write made through bds emits at once and resets the cached
 * fingerprint, so the next poll does not repeat the same event.
 */

const CHANGE = "change";

/** Spec's ladder: 1, 2, 4, 8, 16, then 30 seconds on a poll error. */
const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];

interface Entry {
  emitter: EventEmitter;
  refs: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** null means "unknown": the next poll records it without emitting. */
  fingerprint: string | null;
  failures: number;
  /** Bumped on a local write so an in-flight poll cannot overwrite it. */
  generation: number;
  lastError: string | null;
}

const registry = new Map<string, Entry>();

let cachedPollMs: number | null = null;

function pollMs(): number {
  if (cachedPollMs === null) cachedPollMs = parsePollSeconds() * 1000;
  return cachedPollMs;
}

function quoteIdentifier(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

/**
 * One query over everything a board render depends on. A count change or a
 * newer `updated_at` means some bd process, ours or not, committed a write.
 */
async function readFingerprint(database: string): Promise<string> {
  const db = quoteIdentifier(database);
  const [rows] = await getDoltPool().query(
    `SELECT
       (SELECT COUNT(*) FROM ${db}.issues) AS issues,
       (SELECT COALESCE(MAX(updated_at), '') FROM ${db}.issues) AS updated,
       (SELECT COUNT(*) FROM ${db}.comments) AS comments,
       (SELECT COUNT(*) FROM ${db}.dependencies) AS deps,
       (SELECT COUNT(*) FROM ${db}.labels) AS labels`,
  );
  const row = (rows as Record<string, unknown>[])[0] ?? {};
  const updated = row.updated instanceof Date ? row.updated.toISOString() : row.updated;
  return [row.issues, updated, row.comments, row.deps, row.labels]
    .map((value) => String(value ?? ""))
    .join("|");
}

/**
 * Stable per-project offset for the first poll, so projects do not all poll on
 * one tick. Later polls run at exactly the interval, which keeps that phase and
 * keeps an external write within one interval of its next poll.
 */
function projectJitterMs(projectId: string): number {
  let hash = 0;
  for (let i = 0; i < projectId.length; i += 1) {
    hash = (hash * 31 + projectId.charCodeAt(i)) >>> 0;
  }
  return hash % Math.max(1, Math.floor(pollMs() / 4));
}

function backoffMs(failures: number): number {
  return BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? 30000;
}

function schedule(projectId: string, entry: Entry, delay: number): void {
  if (entry.refs <= 0) return;
  entry.timer = setTimeout(() => {
    entry.timer = null;
    void poll(projectId, entry);
  }, delay);
}

async function poll(projectId: string, entry: Entry): Promise<void> {
  if (entry.refs <= 0) return;
  const generation = entry.generation;
  try {
    const fingerprint = await readFingerprint(projectId);
    if (entry.refs <= 0) return;
    if (entry.generation !== generation) {
      // A local write landed during the query; its immediate emit already
      // covered this change, so do not emit again.
      schedule(projectId, entry, pollMs());
      return;
    }
    const previous = entry.fingerprint;
    entry.fingerprint = fingerprint;
    entry.failures = 0;
    entry.lastError = null;
    if (previous !== null && previous !== fingerprint) entry.emitter.emit(CHANGE);
    schedule(projectId, entry, pollMs());
  } catch (error) {
    if (entry.refs <= 0) return;
    entry.failures += 1;
    const message = (error as Error).message || "unknown error";
    // Log each distinct failure once, not on every retry.
    if (message !== entry.lastError) {
      entry.lastError = message;
      console.warn(`[change-feed] ${projectId}: ${message}`);
    }
    schedule(projectId, entry, backoffMs(entry.failures));
  }
}

/**
 * Subscribe to change events for a project's database. Returns an unsubscribe
 * function. The poller runs only while at least one subscriber exists.
 */
export function subscribeChange(
  projectId: string,
  onChange: () => void,
): () => void {
  if (!isValidProjectDatabase(projectId)) return () => {};

  let entry = registry.get(projectId);
  if (!entry) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0); // many tabs may subscribe to one project
    entry = {
      emitter,
      refs: 0,
      timer: null,
      fingerprint: null,
      failures: 0,
      generation: 0,
      lastError: null,
    };
    registry.set(projectId, entry);
  }

  const e = entry;
  e.refs += 1;
  e.emitter.on(CHANGE, onChange);
  if (e.refs === 1) schedule(projectId, e, projectJitterMs(projectId));

  return () => {
    e.emitter.off(CHANGE, onChange);
    e.refs -= 1;
    if (e.refs <= 0) {
      if (e.timer) clearTimeout(e.timer);
      registry.delete(projectId);
    }
  };
}

/**
 * Read the fingerprint again after a local write and store it, so the next
 * regular poll does not emit a duplicate for the same write.
 */
async function refreshFingerprint(projectId: string, entry: Entry): Promise<void> {
  const generation = entry.generation;
  try {
    const fingerprint = await readFingerprint(projectId);
    if (entry.refs <= 0 || entry.generation !== generation) return;
    entry.fingerprint = fingerprint;
    entry.failures = 0;
    entry.lastError = null;
  } catch {
    // The regular poll retries and reports this.
  }
}

/**
 * A write through bds already completed, so emit without waiting for a poll and
 * refresh the cached fingerprint so the next poll stays quiet for it.
 */
export function notifyLocalWrite(projectId: string): void {
  const entry = registry.get(projectId);
  if (!entry) return;
  entry.generation += 1;
  entry.emitter.emit(CHANGE);
  void refreshFingerprint(projectId, entry);
}
