import { NextResponse } from "next/server";
import { isBdAvailable } from "@/lib/bd";
import { queryRows } from "@/lib/dolt";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

// A probe runs on every readiness poll, so only a new kind of failure logs.
const reported = new Set<string>();

function reportOnce(message: string): void {
  if (reported.has(message)) return;
  reported.add(message);
  log.warn(message);
}

/**
 * Readiness: both dependencies must answer. It queries Dolt directly instead of
 * reading the discovery cache, so stopping Dolt shows here on the next request
 * rather than after the cache's 30 seconds.
 */
export async function GET() {
  let dolt = "ok";
  try {
    await queryRows("SELECT 1");
  } catch (error) {
    dolt = "unavailable";
    reportOnce(`readyz: dolt unavailable: ${(error as Error).message}`);
  }

  const bd = (await isBdAvailable()) ? "ok" : "unavailable";
  if (bd === "unavailable") reportOnce("readyz: bd binary unavailable");

  const ready = dolt === "ok" && bd === "ok";
  return NextResponse.json(
    { status: ready ? "ok" : "unavailable", checks: { dolt, bd } },
    { status: ready ? 200 : 503 },
  );
}
