import "server-only";
import type { Bead, CreateInput, UpdateInput, DepType } from "./schema";
import { ConfigError } from "./config";
import { createBdStore, isBdAvailable } from "./bd";
import { listProjects } from "./dolt";
import { ensureDescriptor, rememberProjects } from "./workspace";

/**
 * Storage abstraction over the `bd` CLI (the source of truth). bd runs inside a
 * generated workspace descriptor under BDS_DATA_DIR, one per discovered
 * database.
 */
export interface DoctorInfo {
  kind: "bd";
  ok: boolean;
  version?: string;
  schemaVersion?: string | null;
  host: string;
  port: number;
  database: string;
  projectId: string;
  /**
   * Legacy field the Settings card still renders. It carries the connection
   * target, never a folder path; the Settings rewrite drops it.
   */
  repoPath: string;
  message: string;
}

export interface BeadsStore {
  kind: "bd";
  list(): Promise<Bead[]>;
  get(id: string): Promise<Bead | null>;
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

/**
 * Resolve a project id to a store. A descriptor is written at boot, so the
 * common path is a filesystem lookup. A project discovered since boot is
 * rebuilt from a fresh discovery before bd runs.
 */
export async function getStore(projectId: string): Promise<BeadsStore> {
  const cached = stores.get(projectId);
  if (cached) return cached;

  let project = ensureDescriptor(projectId);
  if (!project) {
    // The descriptor is missing: boot could not reach Dolt, or the project
    // appeared after the discovery cache was filled.
    let discoveryError: unknown;
    try {
      rememberProjects(await listProjects());
    } catch (error) {
      discoveryError = error;
    }
    project = ensureDescriptor(projectId);
    if (!project && discoveryError) throw discoveryError;
  }
  if (!project) {
    throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
  }
  if (!(await isBdAvailable())) {
    throw new ConfigError(
      `bd is not available. Check that BDS_BD_BIN points at a working bd binary.`,
      "bd_unavailable",
    );
  }
  const store = createBdStore(project.path);
  stores.set(projectId, store);
  return store;
}

/** Reset cached store(s) — one project, or all when no id is given. */
export function resetStore(projectId?: string) {
  if (projectId) {
    stores.delete(projectId);
  } else {
    stores.clear();
  }
}
