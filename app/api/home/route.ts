import { fail, ok } from "@/lib/api";
import { getHome } from "@/lib/home";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The home dashboard snapshot: projects, due deferred beads, merged activity. */
export async function GET() {
  try {
    return ok(await getHome());
  } catch (e) {
    return fail(e);
  }
}
