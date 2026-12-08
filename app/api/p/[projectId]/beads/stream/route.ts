import { subscribeChange } from "@/lib/change-feed";
import { registerSseStream } from "@/lib/sse-registry";
import { getProject, ConfigError } from "@/lib/config";
import { fail } from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ projectId: string }> };

/** Keep the connection alive and let the server notice dead sockets. */
const HEARTBEAT_MS = 25_000;

/**
 * Server-Sent Events stream of beads changes for a project.
 *
 * The server polls the project's database fingerprint (see lib/change-feed) and
 * emits a `change` event whenever it moves, including writes made by bd
 * processes outside this app. The client reacts by refetching
 * `/api/p/<projectId>/beads`, so this stream is signal-only — it carries no bead
 * data of its own.
 */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    // An unknown project would otherwise poll a nonexistent database forever.
    if (!getProject(projectId)) {
      throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
    }
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        let cleaned = false;
        let heartbeat: ReturnType<typeof setInterval> | undefined = undefined;
        let unsub = () => {};
        let unregister = () => {};

        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          if (heartbeat) clearInterval(heartbeat);
          unsub();
          unregister();
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        };
        const close = () => {
          if (closed) return;
          closed = true;
          cleanup();
        };
        const send = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            // A dead socket must release the interval and subscription. Mark
            // and clean up here; `close()` would see `closed` and skip it.
            close();
          }
        };

        // A request that is already aborted never fires "abort", so its
        // interval and subscription would outlive it. Clean up now instead.
        if (req.signal.aborted) {
          close();
          return;
        }

        send(": connected\n\n");
        unsub = subscribeChange(projectId, () => send("event: change\ndata: 1\n\n"));
        heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);

        // Let shutdown close this stream: `next start` drains in-flight requests
        // before exiting, and this one would otherwise never finish.
        unregister = registerSseStream(close);

        req.signal.addEventListener("abort", close);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
