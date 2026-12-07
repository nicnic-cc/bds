import { NextResponse } from "next/server";
import { currentIdentity } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** The proxy has already enforced authentication; this names the actor. */
export function GET(request: Request) {
  const identity = currentIdentity(request.headers);
  if (!identity) {
    return NextResponse.json(
      { error: "Authentication required.", code: "unauthenticated" },
      { status: 401 },
    );
  }
  return NextResponse.json(identity);
}
