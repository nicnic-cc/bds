import { getStore } from "@/lib/store";
import { getConfig } from "@/lib/config";
import { ok, fail } from "@/lib/api";
import { readEvents, buildActivity } from "@/lib/events";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/** Recent activity for a project: database events plus comments from the bead
 *  export. A failed event read falls back to bead timestamps. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    const store = await getStore(projectId);
    const cfg = getConfig();
    const beads = await store.list();
    const events = await readEvents(projectId);

    const items = buildActivity(beads, events, cfg.humanAllowlist).slice(0, 150);
    return ok({ items });
  } catch (e) {
    return fail(e);
  }
}
