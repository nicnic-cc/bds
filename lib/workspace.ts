import "server-only";
import fs from "node:fs";
import path from "node:path";
import { parseEnv, type RuntimeEnv } from "./env";
import { isValidProjectDatabase, type Project } from "./projects";

/**
 * Generated `bd` workspaces. bd needs a directory that contains `.beads`, so the
 * app writes one descriptor per discovered database under BDS_DATA_DIR. The
 * directory is cache: boot deletes it and rebuilds it from discovery, and no
 * user data ever lives here.
 */

export interface WorkspaceProject {
  id: string;
  name: string;
  path: string;
}

/** Projects from the most recent discovery, so a missing descriptor can be rebuilt. */
const known = new Map<string, Project>();

export function rememberProjects(projects: Project[]): void {
  known.clear();
  for (const project of projects) known.set(project.id, project);
}

export function workspacesRoot(env: RuntimeEnv): string {
  return path.join(env.dataDir, "workspaces");
}

export function workspaceDir(projectId: string, env: RuntimeEnv): string {
  return path.join(workspacesRoot(env), projectId);
}

function beadsDir(projectId: string, env: RuntimeEnv): string {
  return path.join(workspaceDir(projectId, env), ".beads");
}

function runtimeEnv(): RuntimeEnv | null {
  try {
    return parseEnv();
  } catch {
    return null;
  }
}

/**
 * The descriptor for a project id, when it exists on disk. Synchronous because
 * the board's metadata and page routes look projects up while rendering.
 */
export function getProject(projectId: string): WorkspaceProject | undefined {
  if (!isValidProjectDatabase(projectId)) return undefined;
  const env = runtimeEnv();
  if (!env) return undefined;
  const dir = workspaceDir(projectId, env);
  const metadata = path.join(dir, ".beads", "metadata.json");
  if (!fs.existsSync(metadata)) return undefined;
  return { id: projectId, name: projectId, path: dir };
}

function descriptorContent(project: Project, env: RuntimeEnv): string {
  return JSON.stringify(
    {
      database: "dolt",
      backend: "dolt",
      dolt_mode: "server",
      dolt_server_host: env.dolt.host,
      dolt_server_user: env.dolt.user,
      dolt_database: project.id,
      project_id: project.projectId,
    },
    null,
    2,
  );
}

/**
 * bd warns on every command when `.beads` is group or world readable, so
 * tighten these when the mount lets us. A mount that refuses chmod (SMB, FUSE)
 * still accepts the writes, and the descriptor is cache, not user data.
 */
function tighten(file: string, mode: number): void {
  try {
    fs.chmodSync(file, mode);
  } catch {
    /* the mount owner controls its mode; writes still work */
  }
}

/** Write one descriptor. */
export function writeDescriptor(project: Project, env: RuntimeEnv): void {
  const dir = beadsDir(project.id, env);
  fs.mkdirSync(dir, { recursive: true });
  tighten(dir, 0o700);

  const metadata = path.join(dir, "metadata.json");
  fs.writeFileSync(metadata, descriptorContent(project, env), { mode: 0o600 });
  tighten(metadata, 0o600);

  const port = path.join(dir, "dolt-server.port");
  fs.writeFileSync(port, String(env.dolt.port), { mode: 0o600 });
  tighten(port, 0o600);
}

/** Add descriptors for new projects and drop directories for projects that are gone. */
export function syncDescriptors(projects: Project[], env: RuntimeEnv): void {
  rememberProjects(projects);
  const root = workspacesRoot(env);
  fs.mkdirSync(root, { recursive: true });

  const keep = new Set(projects.map((project) => project.id));
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() && !keep.has(entry.name)) {
      fs.rmSync(path.join(root, entry.name), { recursive: true, force: true });
    }
  }
  for (const project of projects) writeDescriptor(project, env);
}

/** Boot and connection changes rebuild from scratch, because stale state is never trusted. */
export function rebuildDescriptors(projects: Project[], env: RuntimeEnv): void {
  fs.rmSync(workspacesRoot(env), { recursive: true, force: true });
  syncDescriptors(projects, env);
}

/**
 * Make sure a descriptor exists before a bd call. Returns undefined when the id
 * was never discovered, so the caller can answer `project_not_found`.
 */
export function ensureDescriptor(projectId: string): WorkspaceProject | undefined {
  const existing = getProject(projectId);
  if (existing) return existing;

  const env = runtimeEnv();
  if (!env) return undefined;
  const project = known.get(projectId);
  if (!project) return undefined;
  writeDescriptor(project, env);
  return getProject(projectId);
}
