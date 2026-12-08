import "server-only";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getProject, ConfigError } from "@/lib/config";
import { ensureDataDir, projectAttachmentsDir } from "@/lib/data-dir";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB per image

// The request body carries multipart framing around the file, so the cap sits
// just above the file limit. Checking it before parsing keeps a multi-GB body
// out of memory; without a declared length, the stream is counted as it reads.
const MAX_BODY_BYTES = MAX_BYTES + 1024 * 1024;

/**
 * Parse a multipart body, refusing one over the cap before buffering all of it.
 * Returns null when the body is too large, so the caller answers 400.
 */
async function boundedFormData(req: Request): Promise<FormData | null> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  if (!req.body) return req.formData();

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const contentType = req.headers.get("content-type") ?? "";
  return new Request(req.url, {
    method: req.method,
    headers: { "content-type": contentType },
    body: Buffer.concat(chunks),
  }).formData();
}

/**
 * A project's attachments dir under BDS_DATA_DIR, or a typed error. The root is
 * outside the generated workspace so boot never deletes uploaded images.
 */
function attachmentsDir(projectId: string): string {
  const project = getProject(projectId);
  if (!project) {
    throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
  }
  ensureDataDir();
  return projectAttachmentsDir(projectId);
}

/** Sanitize a single path segment so it can never escape the attachments dir. */
function safeSegment(s: string, fallback: string): string {
  const cleaned = path.basename(s).replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned || fallback;
}

// POST — multipart upload of one image. Fields: file, beadId (real id or draft token).
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const dir = attachmentsDir(projectId);

    let form: FormData | null;
    try {
      form = await boundedFormData(req);
    } catch {
      // The proxy layer caps the body clone at 10 MB, so an oversized multipart
      // upload reaches here truncated and fails to parse. That is bad input,
      // not a server fault.
      return ok({ error: "Could not read the upload", code: "invalid_input" }, 400);
    }
    if (!form) {
      return ok(
        { error: `Image is too large (max ${MAX_BYTES / (1024 * 1024)} MB)`, code: "invalid_input" },
        400,
      );
    }
    const file = form.get("file");
    const beadIdRaw = String(form.get("beadId") || "").trim();
    if (!(file instanceof File)) {
      return ok({ error: "No file uploaded", code: "invalid_input" }, 400);
    }
    if (!beadIdRaw) {
      return ok({ error: "Missing beadId", code: "invalid_input" }, 400);
    }
    if (!file.type.startsWith("image/")) {
      return ok({ error: `Only image files are allowed (got ${file.type || "unknown"})`, code: "invalid_input" }, 400);
    }
    if (file.size > MAX_BYTES) {
      return ok({ error: `Image is too large (max ${MAX_BYTES / (1024 * 1024)} MB)`, code: "invalid_input" }, 400);
    }

    const beadId = safeSegment(beadIdRaw, "draft");
    const original = safeSegment(file.name || "image", "image");
    const stored = `${crypto.randomUUID().slice(0, 8)}-${original}`;

    const targetDir = path.join(dir, beadId);
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    const fullPath = path.join(targetDir, stored);
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(fullPath, buf);

    const ref = `attachment://${beadId}/${stored}`;
    const url = `/api/p/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(beadId)}/${encodeURIComponent(stored)}`;
    const name = file.name ? path.basename(file.name) : original;
    return ok({ ref, url, name }, 201);
  } catch (e) {
    return fail(e);
  }
}

// PUT — finalize: rename a draft attachment folder to the real bead id once it exists.
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const dir = attachmentsDir(projectId);
    // A JSON literal (`null`, a string) parses fine but has no fields. Treat it
    // like malformed JSON: the caller sent a bad body, not a server fault.
    const body = (await req.json().catch(() => null)) as {
      draftId?: string;
      beadId?: string;
    } | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return ok({ error: "Expected a JSON object", code: "invalid_input" }, 400);
    }
    const draftId = safeSegment(String(body.draftId || ""), "");
    const beadId = safeSegment(String(body.beadId || ""), "");
    if (!draftId || !beadId) {
      return ok({ error: "Missing draftId or beadId", code: "invalid_input" }, 400);
    }
    const from = path.join(dir, draftId);
    const to = path.join(dir, beadId);
    if (!fs.existsSync(from)) {
      // Nothing was uploaded under the draft token — a clean no-op.
      return ok({ moved: false });
    }
    fs.mkdirSync(path.dirname(to), { recursive: true, mode: 0o700 });
    if (fs.existsSync(to)) {
      // Merge: move each file individually if the target dir already exists.
      for (const f of fs.readdirSync(from)) {
        fs.renameSync(path.join(from, f), path.join(to, f));
      }
      fs.rmdirSync(from);
    } else {
      fs.renameSync(from, to);
    }
    return ok({ moved: true });
  } catch (e) {
    return fail(e);
  }
}
