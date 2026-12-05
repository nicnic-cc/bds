import "server-only";
import fs from "node:fs";
import path from "node:path";
import { getConfig, listProjects, type ProjectEntry } from "./config";
import { getStore } from "./store";
import { buildActivity, readInteractions, type ActivityItem } from "./interactions";

/**
 * One snapshot for the home dashboard: every registered project, the deferred
 * beads that are due, and one activity feed merged across projects.
 *
 * One `bd export` per project feeds both the bead list and the due rows, because
 * bd 1.3.4 includes `defer_until` in the export. The whole build is cached
 * briefly because it spawns a bd process per project.
 */

const CACHE_MS = 30_000;
const MAX_ACTIVITY = 150;
/** Keep concurrent bd processes low. Each project already serializes its own. */
const CONCURRENCY = 4;

export interface DueItem {
  projectId: string;
  projectName: string;
  id: string;
  title: string;
  priority: number;
  issueType: string;
  deferUntil: string;
}

export interface HomeActivityItem extends ActivityItem {
  projectId: string;
  projectName: string;
}

export interface HomeProject extends ProjectEntry {
  hasBeads: boolean;
  dueCount: number;
}

export interface HomeError {
  projectId: string;
  projectName: string;
  message: string;
}

export interface HomeData {
  generatedAt: string;
  projects: HomeProject[];
  due: DueItem[];
  activity: HomeActivityItem[];
  errors: HomeError[];
}

interface ProjectRead {
  due: DueItem[];
  activity: HomeActivityItem[];
  error?: HomeError;
}

function hasBeads(projectPath: string): boolean {
  try {
    return fs.existsSync(path.join(projectPath, ".beads"));
  } catch {
    return false;
  }
}

async function readProject(
  project: ProjectEntry,
  humanAllowlist: string[],
): Promise<ProjectRead> {
  try {
    // Home is a read, not an open: keep lastOpened for real project visits.
    const store = await getStore(project.id, { touch: false });
    const beads = await store.list();
    const events = readInteractions(project.path);

    const due: DueItem[] = [];
    for (const bead of beads) {
      if (bead.status !== "deferred" || !bead.defer_until) continue;
      due.push({
        projectId: project.id,
        projectName: project.name,
        id: bead.id,
        title: bead.title,
        priority: bead.priority,
        issueType: bead.issue_type,
        deferUntil: bead.defer_until,
      });
    }

    return {
      due,
      activity: buildActivity(beads, events, humanAllowlist).map((item) => ({
        ...item,
        projectId: project.id,
        projectName: project.name,
      })),
    };
  } catch (err) {
    return {
      due: [],
      activity: [],
      error: {
        projectId: project.id,
        projectName: project.name,
        message: err instanceof Error ? err.message : "could not read this project",
      },
    };
  }
}

/** Run `fn` over `items` with at most `limit` in flight. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i]);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

/** Newest first. A missing or invalid timestamp sinks to the bottom. */
function byAtDesc(a: { at: string }, b: { at: string }): number {
  const ta = Date.parse(a.at);
  const tb = Date.parse(b.at);
  if (!Number.isFinite(ta)) return 1;
  if (!Number.isFinite(tb)) return -1;
  return tb - ta;
}

async function buildHome(): Promise<HomeData> {
  const cfg = getConfig();
  const projects = listProjects();
  const reads = await mapLimit(projects, CONCURRENCY, (project) =>
    readProject(project, cfg.humanAllowlist),
  );

  const dueCounts = new Map<string, number>();
  const due: DueItem[] = [];
  const activity: HomeActivityItem[] = [];
  const errors: HomeError[] = [];

  reads.forEach((read, i) => {
    if (read.error) errors.push(read.error);
    due.push(...read.due);
    dueCounts.set(projects[i].id, read.due.length);
    activity.push(...read.activity);
  });

  due.sort((a, b) => Date.parse(a.deferUntil) - Date.parse(b.deferUntil));
  activity.sort(byAtDesc);

  return {
    generatedAt: new Date().toISOString(),
    projects: projects.map((project) => ({
      ...project,
      hasBeads: hasBeads(project.path),
      dueCount: dueCounts.get(project.id) ?? 0,
    })),
    due,
    activity: activity.slice(0, MAX_ACTIVITY),
    errors,
  };
}

let cache: { at: number; data: HomeData } | null = null;
let inflight: Promise<HomeData> | null = null;

/** One 30-second snapshot shared by every home request. */
export async function getHome(): Promise<HomeData> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.data;
  if (inflight) return inflight;
  inflight = buildHome()
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}
