import { listProjects } from "@/lib/dolt";
import { ok, fail } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const projects = await listProjects();
    return ok({ projects, error: null });
  } catch (error) {
    return fail(error);
  }
}
