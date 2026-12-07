import type { Bead, CreateInput, UpdateInput, DepType, ActivityKind } from "./schema";
import type { TimeFormat } from "./beads-view";

export interface Meta {
  kind: "bd";
  humanActor: string;
  humanAllowlist: string[];
  pollIntervalMs: number;
  archiveMode: "label" | "off";
  archiveLabel: string;
  timeFormat: TimeFormat;
  /** Viewer mode (SCOTTY_READ_ONLY): the server refuses writes; the UI hides them. */
  readOnly?: boolean;
  /** Label prefix (SCOTTY_LANE_PREFIX) that partitions work into Focus-view lane chips. */
  lanePrefix?: string | null;
}
export interface BeadsResponse {
  beads: Bead[];
  meta: Meta;
}

export interface ActivityItem {
  id: string;
  issueId: string;
  title: string;
  actor: string;
  origin: "human" | "agent";
  action: string;
  actionKind: ActivityKind;
  detail?: string;
  at: string;
}
export interface ActivityResponse {
  items: ActivityItem[];
}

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
export interface HomeError {
  projectId: string;
  projectName: string;
  message: string;
}

export interface InsightsData {
  days: number;
  throughput: { date: string; human: number; agent: number; total: number }[];
  createdClosed: { date: string; created: number; closed: number }[];
  cycle: {
    overall: { p50: number; p90: number; count: number };
    human: { p50: number; p90: number; count: number };
    agent: { p50: number; p90: number; count: number };
  };
  aging: { id: string; title: string; days: number; origin: "human" | "agent" }[];
  columns: { id: string; name: string; color: string; count: number }[];
  hasEvents: boolean;
}

export interface ProjectInfo {
  id: string;
  name: string;
  projectId: string;
  healthy: boolean;
}
export interface ProjectsResponse {
  projects: ProjectInfo[];
  error?: string | null;
}

export interface HomeProject extends ProjectInfo {
  dueCount: number;
}
export interface HomeResponse {
  generatedAt: string;
  projects: HomeProject[];
  due: DueItem[];
  activity: HomeActivityItem[];
  errors: HomeError[];
}

export interface DoctorResponse {
  kind: "bd";
  ok: boolean;
  version?: string;
  schemaVersion?: string | null;
  host: string;
  port: number;
  database: string;
  projectId: string;
  repoPath: string;
  message: string;
  project: { id: string; name: string } | null;
  config: {
    humanActor: string;
    humanAllowlist: string[];
    pollIntervalMs: number;
    archiveMode: "label" | "off";
    archiveLabel: string;
    timeFormat: TimeFormat;
  };
}

/**
 * An error from the scotty API that preserves the server's machine-stable
 * `code` and any raw `detail`. The plain `Error` thrown before this dropped
 * both, so the UI had nothing to key off but the message string.
 */
export class ApiError extends Error {
  code?: string;
  detail?: string;
  status: number;
  constructor(message: string, status: number, code?: string, detail?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

/**
 * A session that expired mid-use sends the browser to the login page with the
 * current path so it can come back. The login page itself does a raw fetch, so
 * a wrong password never bounces through here.
 */
function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  const { pathname, search } = window.location;
  if (pathname === "/login") return;
  window.location.replace(
    `/login?next=${encodeURIComponent(pathname + search)}`,
  );
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) redirectToLogin();
    const b = body as { error?: string; code?: string; detail?: string };
    throw new ApiError(
      b.error || `Request failed (${res.status})`,
      res.status,
      b.code,
      b.detail,
    );
  }
  return body as T;
}

const enc = encodeURIComponent;
const base = (projectId: string) => `/api/p/${enc(projectId)}`;

export const api = {
  viewerMode: () => request<{ readOnly: boolean }>("/api/viewer-mode", { cache: "no-store" }),
  setViewerMode: (readOnly: boolean) => request<{ readOnly: boolean }>("/api/viewer-mode", {
    method: "PUT", body: JSON.stringify({ readOnly }),
  }),
  list: (projectId: string) => request<BeadsResponse>(`${base(projectId)}/beads`),
  get: (projectId: string, id: string) => request<Bead>(`${base(projectId)}/beads/${enc(id)}`),
  create: (projectId: string, input: CreateInput) =>
    request<Bead>(`${base(projectId)}/beads`, { method: "POST", body: JSON.stringify(input) }),
  update: (projectId: string, id: string, patch: UpdateInput) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  setStatus: (projectId: string, id: string, status: string, reason?: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/status`, {
      method: "POST",
      body: JSON.stringify({ status, reason }),
    }),
  remove: (projectId: string, id: string) =>
    request<{ deleted: string }>(`${base(projectId)}/beads/${enc(id)}`, { method: "DELETE" }),
  addComment: (projectId: string, id: string, text: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/comments`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  addDep: (projectId: string, id: string, depends_on_id: string, type: DepType) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/deps`, {
      method: "POST",
      body: JSON.stringify({ depends_on_id, type }),
    }),
  removeDep: (projectId: string, id: string, depends_on_id: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/deps`, {
      method: "DELETE",
      body: JSON.stringify({ depends_on_id }),
    }),
  createGate: (projectId: string, id: string, reason?: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/gate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  archive: (projectId: string, id: string) =>
    request<Bead>(`${base(projectId)}/beads/${enc(id)}/archive`, { method: "POST" }),
  doctor: (projectId: string) => request<DoctorResponse>(`${base(projectId)}/doctor`),

  activity: (projectId: string) => request<ActivityResponse>(`${base(projectId)}/activity`),

  home: () => request<HomeResponse>("/api/home"),

  insights: (projectId: string, days: number) =>
    request<InsightsData>(`${base(projectId)}/insights?days=${days}`),

  // Act on a "Needs You" (human-labelled) bead, mirroring `bd human`.
  human: {
    respond: (projectId: string, id: string, text: string) =>
      request<Bead>(`${base(projectId)}/beads/${enc(id)}/human`, {
        method: "POST",
        body: JSON.stringify({ action: "respond", text }),
      }),
    dismiss: (projectId: string, id: string) =>
      request<Bead>(`${base(projectId)}/beads/${enc(id)}/human`, {
        method: "POST",
        body: JSON.stringify({ action: "dismiss" }),
      }),
  },

  // Manual per-column board ordering (stored in app config, not in beads).
  order: {
    get: (projectId: string) =>
      request<{ orders: Record<string, string[]> }>(`${base(projectId)}/order`),
    set: (projectId: string, columnId: string, ids: string[]) =>
      request<{ orders: Record<string, string[]> }>(`${base(projectId)}/order`, {
        method: "PUT",
        body: JSON.stringify({ columnId, ids }),
      }),
  },

  // Image attachments stored under BDS_DATA_DIR/attachments/<projectId>/<beadId>/.
  attachments: {
    upload: async (projectId: string, beadId: string, file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("beadId", beadId);
      // No JSON Content-Type — let the browser set the multipart boundary.
      const res = await fetch(`${base(projectId)}/attachments`, { method: "POST", body: fd });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((body as { error?: string }).error || `Upload failed (${res.status})`);
      }
      return body as { ref: string; url: string; name: string };
    },
    finalize: (projectId: string, draftId: string, beadId: string) =>
      request<{ moved: boolean }>(`${base(projectId)}/attachments`, {
        method: "PUT",
        body: JSON.stringify({ draftId, beadId }),
      }),
    /** Map an `attachment://<beadId>/<file>` ref to its serve URL. */
    urlFor: (projectId: string, ref: string) => {
      const rel = ref.replace(/^attachment:\/\//, "");
      // encodeURIComponent leaves "." and ".." alone, and the browser would
      // resolve them, steering a ref from bead text to another same-origin URL.
      const encoded = rel
        .split("/")
        .filter((segment) => segment && segment !== "." && segment !== "..")
        .map(encodeURIComponent)
        .join("/");
      return `${base(projectId)}/attachments/${encoded}`;
    },
  },

  saveConfig: (patch: Record<string, unknown>) =>
    request<DoctorResponse["config"]>("/api/config", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),

  projects: {
    list: () => request<ProjectsResponse>("/api/projects"),
    refresh: () =>
      request<ProjectsResponse>("/api/projects/refresh", { method: "POST" }),
  },

  auth: {
    session: () =>
      request<{ actor: string; mode: "password" | "proxy" | "none" }>(
        "/api/auth/session",
      ),
    logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  },
};
