import "server-only";
import type { Bead, CreateInput, UpdateInput, DepType, DueRow } from "./schema";
import { getProject, touchProject, ConfigError } from "./config";
import { createBdStore, isBdAvailable } from "./bd";

/**
 * Storage abstraction over the `bd` CLI (the source of truth).
 */
export interface DoctorInfo {
  kind: "bd";
  ok: boolean;
  version?: string;
  repoPath: string;
  message: string;
}

export interface BeadsStore {
  kind: "bd";
  list(): Promise<Bead[]>;
  get(id: string): Promise<Bead | null>;
  /** Deferred beads with a non-null `defer_until`, oldest first. */
  dueDeferred(): Promise<DueRow[]>;
  create(input: CreateInput, actor: string): Promise<Bead>;
  update(id: string, patch: UpdateInput, actor: string): Promise<Bead>;
  /**
   * `reason` is only meaningful when closing — bd records it via
   * `bd close --reason`, and there is no way to attach one after the fact.
   */
  setStatus(id: string, status: string, actor: string, reason?: string): Promise<Bead>;
  remove(id: string, actor: string): Promise<void>;
  addComment(id: string, text: string, actor: string): Promise<Bead>;
  addDep(id: string, dependsOnId: string, type: DepType, actor: string): Promise<Bead>;
  removeDep(id: string, dependsOnId: string, actor: string): Promise<Bead>;
  /** Create a human approval gate that blocks `blocks` (`bd gate create --type human`). */
  createGate(blocks: string, reason: string | undefined, actor: string): Promise<Bead>;
  removeLabel(id: string, label: string, actor: string): Promise<Bead>;
  archive(id: string, actor: string): Promise<Bead>;
  doctor(): Promise<DoctorInfo>;
}

// One store per project id.
const stores = new Map<string, BeadsStore>();
// Projects whose lastOpened was recorded this process. The home dashboard
// reads every project, so only a real open should count.
const opened = new Set<string>();

function markOpened(projectId: string, opts: { touch?: boolean }) {
  if (opts.touch === false || opened.has(projectId)) return;
  opened.add(projectId);
  touchProject(projectId);
}

export async function getStore(
  projectId: string,
  opts: { touch?: boolean } = {},
): Promise<BeadsStore> {
  const cached = stores.get(projectId);
  if (cached) {
    markOpened(projectId, opts);
    return cached;
  }

  const project = getProject(projectId);
  if (!project) {
    throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
  }
  if (!(await isBdAvailable(project.path))) {
    throw new ConfigError(
      `bd is not available for "${project.name}" (${project.path}). ` +
        `Check that bd is installed and the folder still contains a .beads directory.`,
      "bd_unavailable",
    );
  }
  const store = createBdStore(project.path);
  stores.set(projectId, store);
  markOpened(projectId, opts);
  return store;
}

/** Reset cached store(s) — one project, or all when no id is given. */
export function resetStore(projectId?: string) {
  if (projectId) {
    stores.delete(projectId);
    opened.delete(projectId);
  } else {
    stores.clear();
    opened.clear();
  }
}
