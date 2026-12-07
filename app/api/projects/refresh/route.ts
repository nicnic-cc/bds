import { refreshProjects } from "@/lib/dolt";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Drop the discovery cache, then return the fresh list. */
export async function POST() {
  try {
    const projects = await refreshProjects();
    return ok({ projects, error: null });
  } catch (error) {
    return fail(error);
  }
}
