import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Liveness only: the process answers, so the container runtime must not restart
 * it because Dolt is down. Dependencies are the readiness route's job.
 */
export function GET() {
  return NextResponse.json({ status: "ok" });
}
