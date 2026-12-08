import { z } from "zod";
import { getColumnOrders, getProject, setColumnOrder, ConfigError } from "@/lib/config";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

const putSchema = z.object({
  columnId: z.string().min(1),
  ids: z.array(z.string()),
});

/** An unknown project must 404, not read or persist an order under a made-up id. */
function requireProject(projectId: string): void {
  if (!getProject(projectId)) {
    throw new ConfigError(`Unknown project: ${projectId}`, "unknown_project");
  }
}

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    requireProject(projectId);
    return ok({ orders: getColumnOrders(projectId) });
  } catch (e) {
    return fail(e);
  }
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const { projectId } = await params;
    requireProject(projectId);
    const { columnId, ids } = putSchema.parse(await req.json());
    return ok({ orders: setColumnOrder(projectId, columnId, ids) });
  } catch (e) {
    return fail(e);
  }
}
