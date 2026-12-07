import { NextResponse } from "next/server";
import { authConfig, cookieOptions, SESSION_COOKIE } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Sessions are signed tokens with no server-side store, so logout clears the
 * cookie. The next request carries no token and is refused.
 */
export async function POST(request: Request) {
  const response = NextResponse.json({ ok: true });
  const config = authConfig();
  response.cookies.set(SESSION_COOKIE, "", {
    ...cookieOptions(request, config),
    maxAge: 0,
    expires: new Date(0),
  });
  return response;
}
