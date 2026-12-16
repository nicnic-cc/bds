import "server-only";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  beadSchema,
  unwrapEnvelope,
  type Bead,
  type CreateInput,
  type UpdateInput,
  type DepType,
} from "./schema";
import type { BeadsStore, DoctorInfo } from "./store";
import { getConfig } from "./config";
import { parseEnv, type RuntimeEnv } from "./env";
import { notifyLocalWrite } from "./change-feed";

const pExecFile = promisify(execFile);

function bdBin(): string {
  return process.env.BDS_BD_BIN?.trim() || "bd";
}

/** One bd call's hard timeout in milliseconds. */
function bdTimeoutMs(env: RuntimeEnv): number {
  return Math.max(1, Math.round(env.bdTimeoutSeconds * 1000));
}

/**
 * The connection environment every bd call needs. bd reads the server address
 * from the workspace descriptor, but the password, TLS switch and commit policy
 * come from the environment. `BD_DOLT_AUTO_COMMIT=on` makes each write commit,
 * which the change feed and Dolt history both depend on.
 *
 * bd 1.4.0 only sends credentials when a private source confirms the
 * descriptor's host. The descriptor alone is not enough, so every call carries
 * `BEADS_DOLT_SERVER_HOST` (and the port, which the descriptor omits).
 */
function bdEnv(env: RuntimeEnv, actor?: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {
    ...process.env,
    BEADS_DOLT_PASSWORD: env.dolt.password,
    BEADS_DOLT_SERVER_HOST: env.dolt.host,
    BEADS_DOLT_SERVER_PORT: String(env.dolt.port),
    BD_JSON_ENVELOPE: "1",
    BD_DOLT_AUTO_COMMIT: "on",
  };
  if (env.dolt.tls) next.BEADS_DOLT_SERVER_TLS = "1";
  else delete next.BEADS_DOLT_SERVER_TLS;
  if (actor) next.BEADS_ACTOR = actor;
  else delete next.BEADS_ACTOR;
  return next;
}

function descriptorDetails(workspaceDir: string): { database: string; projectId: string } {
  try {
    const meta = JSON.parse(
      fs.readFileSync(path.join(workspaceDir, ".beads", "metadata.json"), "utf8"),
    ) as Record<string, unknown>;
    return {
      database:
        typeof meta.dolt_database === "string" ? meta.dolt_database : path.basename(workspaceDir),
      projectId: typeof meta.project_id === "string" ? meta.project_id : "",
    };
  } catch {
    return { database: path.basename(workspaceDir), projectId: "" };
  }
}

/**
 * The workspace directory is `<BDS_DATA_DIR>/workspaces/<database>`, so its
 * basename is the project id the change feed is keyed by.
 */
function notifyWrite(repoPath: string): void {
  notifyLocalWrite(path.basename(repoPath));
}

export class BdError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "BdError";
    this.code = code;
  }
}

/**
 * Run a bd command. Args are passed as an array (no shell) so titles and
 * descriptions are injection-safe. Always requests the JSON envelope.
 */
async function runBdRaw(
  args: string[],
  opts: { repoPath: string; actor?: string },
): Promise<string> {
  const env = parseEnv();
  try {
    const { stdout } = await pExecFile(bdBin(), args, {
      cwd: opts.repoPath,
      maxBuffer: 32 * 1024 * 1024,
      env: bdEnv(env, opts.actor),
      timeout: bdTimeoutMs(env),
      // SIGKILL, not the default SIGTERM: a hung bd must not outlive the request.
      killSignal: "SIGKILL",
    });
    return stdout;
  } catch (err: unknown) {
    const e = err as {
      stdout?: string;
      stderr?: string;
      message?: string;
      killed?: boolean;
    };
    // execFile sets killed when its own timeout fired. Check it before the
    // stderr parse, since a killed process leaves no JSON error to read.
    if (e.killed) {
      throw new BdError(
        `bd ${args[0] ?? "command"} did not finish within ${env.bdTimeoutSeconds}s`,
        "bd_timeout",
      );
    }
    // With --json, bd writes its error to stdout or stderr depending on the
    // command, inside the BD_JSON_ENVELOPE wrapper. Missing either one left
    // the user with a bare "Command failed".
    const stderr = (e.stderr || "").trim();
    const jsonError = bdJsonError(stderr) ?? bdJsonError(e.stdout || "");
    if (jsonError) throw new BdError(jsonError.error, jsonError.code);
    // bd emits the pending-migration block as PLAIN-TEXT stderr, not the JSON
    // envelope, so it would otherwise fall through uncoded and dump ~200 words
    // of raw text into a toast. Tag it here so the UI keys off a stable code
    // rather than string-matching in React. (gastownhall/beads#4259)
    if (/pending schema migration|BD_ALLOW_REMOTE_MIGRATE|#4259/i.test(stderr)) {
      throw new BdError(stderr, "schema_migration_required");
    }
    throw new BdError(stderr || e.message || "bd command failed");
  }
}

function bdJsonError(text: string): { error: string; code?: string } | null {
  try {
    const parsed = unwrapEnvelope(JSON.parse(text.trim())) as { error?: unknown; code?: unknown } | null;
    if (parsed && typeof parsed.error === "string" && parsed.error) {
      return { error: parsed.error, code: typeof parsed.code === "string" ? parsed.code : undefined };
    }
  } catch {
    // Not JSON: plain-text stderr, handled below.
  }
  return null;
}

async function runBdJson<T = unknown>(
  args: string[],
  opts: { repoPath: string; actor?: string },
): Promise<T> {
  // A "--" terminator makes every later token positional, so --json has to go
  // before it or bd would treat it as a value.
  const terminator = args.indexOf("--");
  const withJson =
    terminator === -1
      ? [...args, "--json"]
      : [...args.slice(0, terminator), "--json", ...args.slice(terminator)];
  const out = await runBdRaw(withJson, opts);
  return unwrapEnvelope(JSON.parse(out)) as T;
}

/**
 * User-supplied positional values go after a "--" terminator. bd parses a
 * leading "-" as a flag: a title of "-x" fails the call, "--help" prints help
 * and succeeds, and a comment of "--help" is silently lost. Flags must come
 * before the terminator.
 */
function positionals(flags: string[], ...values: string[]): string[] {
  return [...flags, "--", ...values];
}

/** Parse `bd export --json` JSONL output into validated beads. */
function parseExport(jsonl: string): Bead[] {
  const beads: Bead[] = [];
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const parsed = beadSchema.safeParse(obj);
    // Skip memory/non-issue records (they lack required issue fields).
    if (parsed.success && parsed.data.issue_type) beads.push(parsed.data);
  }
  return beads;
}

// ---- bd serialization (embedded Dolt is single-writer *per database*) ----
// EVERY bd invocation — including read-only `export`/`show` — rewrites the
// embedded-Dolt store, so reads MUST serialize with writes too. Running them
// concurrently corrupts persists ("Unable to write SST file …") and collides on
// compaction ("Another write batch or compaction is already active").
// Keyed by repoPath so same-project bd calls serialize while different projects
// run in parallel.
const writeChains = new Map<string, Promise<unknown>>();
function serializeWrite<T>(repoPath: string, fn: () => Promise<T>): Promise<T> {
  const prev = writeChains.get(repoPath) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  writeChains.set(
    repoPath,
    next.catch(() => {}),
  );
  return next;
}

// The availability of the bd binary does not depend on a project folder, but it
// can change while the server runs: a binary is installed, replaced or removed.
// A short TTL lets readiness (and every project route) follow that without a
// restart, while still keeping a burst of requests to one probe.
const AVAILABILITY_TTL_MS = 5_000;
let availability: { value: boolean; checkedAt: number } | undefined;
let availabilityProbe: Promise<boolean> | undefined;

export async function isBdAvailable(): Promise<boolean> {
  if (availability && Date.now() - availability.checkedAt < AVAILABILITY_TTL_MS) {
    return availability.value;
  }
  if (availabilityProbe) return availabilityProbe;
  availabilityProbe = (async () => {
    const env = parseEnv();
    let value = true;
    try {
      await pExecFile(bdBin(), ["--version"], {
        timeout: bdTimeoutMs(env),
        killSignal: "SIGKILL",
      });
    } catch {
      value = false;
    }
    availability = { value, checkedAt: Date.now() };
    return value;
  })().finally(() => {
    availabilityProbe = undefined;
  });
  return availabilityProbe;
}

let cachedVersion: string | null | undefined;

/**
 * The bd binary's version banner, checked once per process. Boot logs it; a
 * missing binary is reported as unavailable rather than failing startup.
 */
export async function bdVersion(): Promise<string | null> {
  if (cachedVersion !== undefined) return cachedVersion;
  const env = parseEnv();
  try {
    const { stdout } = await pExecFile(bdBin(), ["--version"], {
      env: bdEnv(env),
      timeout: bdTimeoutMs(env),
      killSignal: "SIGKILL",
    });
    cachedVersion = stdout.trim() || null;
  } catch {
    cachedVersion = null;
  }
  return cachedVersion;
}

export function createBdStore(repoPath: string): BeadsStore {
  const ro = { repoPath };
  const rw = (actor: string) => ({ repoPath, actor });
  // Collapse concurrent list() callers (the polling views) onto one in-flight export.
  let inflightList: Promise<Bead[]> | null = null;

  async function show(id: string): Promise<Bead> {
    // bd 1.0.5 `show <id> --json` returns its envelope `data` as an ARRAY even
    // for a single id, while beadSchema expects one object. Unwrap before parse.
    const data = await runBdJson(positionals(["show"], id), ro);
    const rec = Array.isArray(data) ? data[0] : data;
    if (!rec) throw new BdError(`bead ${id} not found`, "not_found");
    const parsed = beadSchema.safeParse(rec);
    if (!parsed.success) {
      const detail = parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      throw new BdError(`could not parse bead ${id}: ${detail}`, "parse_error");
    }
    return parsed.data;
  }

  return {
    kind: "bd",

    async list() {
      // Dedupe concurrent callers onto one in-flight export, and serialize that
      // export with all other bd ops so reads can't collide with writes/compaction.
      if (inflightList) return inflightList;
      inflightList = serializeWrite(repoPath, async () =>
        parseExport(await runBdRaw(["export", "--json"], ro)),
      );
      try {
        return await inflightList;
      } finally {
        inflightList = null;
      }
    },

    async get(id) {
      // Serialized too — `bd show` rewrites the store like any other invocation.
      return serializeWrite(repoPath, async () => {
        try {
          return await show(id);
        } catch (e) {
          if (e instanceof BdError && e.code === "not_found") return null;
          throw e;
        }
      });
    },

    create(input: CreateInput, actor: string) {
      return serializeWrite(repoPath, async () => {
        // --title rather than the positional title: a title starting with "-"
        // must reach bd as data, never as a flag.
        const args = [
          "create",
          "--title",
          input.title,
          "-t",
          input.issue_type,
          "--priority",
          String(input.priority),
        ];
        if (input.description) args.push("--description", input.description);
        if (input.assignee) args.push("--assignee", input.assignee);
        if (input.labels?.length) args.push("-l", input.labels.join(","));
        if (input.parent) args.push("--parent", input.parent);
        const created = await runBdJson<{ id: string }>(args, rw(actor));
        const id = created.id;
        if (input.backlog) {
          await runBdRaw(positionals(["update", "-s", "deferred"], id), rw(actor));
        }
        notifyWrite(repoPath);
        return show(id);
      });
    },

    update(id, patch: UpdateInput, actor: string) {
      return serializeWrite(repoPath, async () => {
        const flags: string[] = [];
        if (patch.title !== undefined) flags.push("--title", patch.title);
        if (patch.description !== undefined) flags.push("--description", patch.description);
        if (patch.status !== undefined) flags.push("-s", patch.status);
        if (patch.priority !== undefined) flags.push("--priority", String(patch.priority));
        if (patch.issue_type !== undefined) flags.push("-t", patch.issue_type);
        if (patch.assignee !== undefined) flags.push("--assignee", patch.assignee);
        // `!== undefined` rather than a truthiness check: `""` is the detach
        // signal, so `if (patch.parent)` would make detaching inexpressible.
        if (patch.parent !== undefined) flags.push("--parent", patch.parent);
        // Labels are replace-all. `bd update --set-labels ""` is silently
        // dropped (verified against bd 1.1.0) — an empty value never clears —
        // so the "remove every label" case has to go through --remove-label
        // with the bead's current labels instead.
        if (patch.labels !== undefined) {
          if (patch.labels.length) {
            flags.push("--set-labels", patch.labels.join(","));
          } else {
            const current = (await show(id)).labels ?? [];
            if (current.length) flags.push("--remove-label", current.join(","));
          }
        }
        // `bd update <id>` with no field flags is a no-op error; skip the call
        // when clearing labels on a bead that had none.
        if (flags.length) {
          await runBdRaw(positionals(["update", ...flags], id), rw(actor));
          notifyWrite(repoPath);
        }
        return show(id);
      });
    },

    setStatus(id, status, actor, reason) {
      return serializeWrite(repoPath, async () => {
        if (status === "closed") {
          const flags = ["close"];
          // Only `bd close --reason` persists a close reason, and re-closing an
          // already-closed bead won't overwrite it — so this is the one chance
          // to record why. Args go through execFile, so prose is safe verbatim.
          const trimmed = reason?.trim();
          if (trimmed) flags.push("--reason", trimmed);
          await runBdRaw(positionals(flags, id), rw(actor));
        } else {
          await runBdRaw(positionals(["update", "-s", status], id), rw(actor));
        }
        notifyWrite(repoPath);
        return show(id);
      });
    },

    remove(id, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(positionals(["delete", "--force"], id), rw(actor));
        notifyWrite(repoPath);
      });
    },

    addComment(id, text, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(positionals(["comment"], id, text), rw(actor));
        notifyWrite(repoPath);
        return show(id);
      });
    },

    addDep(id, dependsOnId, type: DepType, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(positionals(["dep", "add", "-t", type], id, dependsOnId), rw(actor));
        notifyWrite(repoPath);
        return show(id);
      });
    },

    removeDep(id, dependsOnId, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(positionals(["dep", "remove"], id, dependsOnId), rw(actor));
        notifyWrite(repoPath);
        return show(id);
      });
    },

    createGate(blocks, reason, actor) {
      return serializeWrite(repoPath, async () => {
        const args = ["gate", "create", "--type", "human", "--blocks", blocks];
        if (reason) args.push("--reason", reason);
        // `bd gate create --json` returns the created gate object (incl. its id).
        const created = await runBdJson<{ id: string }>(args, rw(actor));
        notifyWrite(repoPath);
        return show(created.id);
      });
    },

    removeLabel(id, label, actor) {
      return serializeWrite(repoPath, async () => {
        await runBdRaw(positionals(["update", "--remove-label", label], id), rw(actor));
        notifyWrite(repoPath);
        return show(id);
      });
    },

    archive(id, actor) {
      return serializeWrite(repoPath, async () => {
        const { archiveLabel } = getConfig();
        await runBdRaw(positionals(["close"], id), rw(actor));
        await runBdRaw(positionals(["label", "add"], id, archiveLabel), rw(actor));
        notifyWrite(repoPath);
        return show(id);
      });
    },

    async doctor(): Promise<DoctorInfo> {
      const env = parseEnv();
      const details = descriptorDetails(repoPath);
      let version: string | undefined;
      let schemaVersion: string | null = null;
      let ok = true;
      let message = `Connected to ${details.database} on ${env.dolt.host}:${env.dolt.port}`;
      try {
        const { stdout } = await pExecFile(bdBin(), ["--version"], {
          cwd: repoPath,
          env: bdEnv(env),
          timeout: bdTimeoutMs(env),
          killSignal: "SIGKILL",
        });
        version = stdout.trim();
      } catch (e) {
        ok = false;
        message = (e as Error).message;
      }
      if (ok) {
        try {
          const info = await runBdJson<{ schema?: { schema_version?: string } }>(
            ["info", "--schema"],
            ro,
          );
          schemaVersion = info.schema?.schema_version ?? null;
        } catch {
          // Schema details are diagnostic only; the version check already passed.
        }
      }
      return {
        kind: "bd",
        ok,
        version,
        schemaVersion,
        host: env.dolt.host,
        port: env.dolt.port,
        database: details.database,
        projectId: details.projectId,
        repoPath: `${env.dolt.host}:${env.dolt.port}`,
        message,
      };
    },
  };
}
