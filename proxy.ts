import { NextResponse, type NextRequest } from "next/server";
import { isReadOnly } from "@/lib/config";
import {
  checkHost,
  checkOrigin,
  type GuardVerdict,
} from "@/lib/request-guard";
import { currentIdentity, isPublicPath, safeNext } from "@/lib/auth";

/**
 * One choke point for three request checks, in this order:
 *
 * 1. Host: refuse a name DNS rebinding could forge. Runs for public paths too.
 * 2. Authentication: every page and API route except isPublicPath() needs a
 *    session (password mode) or a trusted proxy header (proxy mode). A page
 *    redirects to /login?next=<path>; an API route answers 401.
 * 3. Origin: refuse a write sent from another website. Runs after
 *    authentication, so an anonymous cross-site write is a plain 401.
 *
 * Then the viewer-mode guard (BDS_READ_ONLY=1) refuses project-data
 * mutations. That is a viewing preference, not access control, so it stays
 * after authentication.
 *
 * `proxy`, not `middleware`: Next 16 renamed the convention, and proxy is
 * always the Node runtime. That is what lets it read process.env and node:crypto
 * at request time.
 */
const reported = new Set<string>();

function refuse(
  req: NextRequest,
  verdict: Extract<GuardVerdict, { ok: false }>,
  status = 403,
) {
  // Key on the verdict code, never the message: the message embeds the
  // attacker-chosen Host or Origin, so a per-message key grows the Set and the
  // log without bound. One warning per refusal kind keeps both bounded.
  const key = verdict.code;
  if (!reported.has(key)) {
    reported.add(key);
    console.warn(
      `[bds] warn ${req.method} ${req.nextUrl.pathname} refused: ${verdict.error}`,
    );
  }
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: verdict.error, code: verdict.code },
      { status },
    );
  }
  return new NextResponse(verdict.error, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  const hostVerdict = checkHost({
    host: req.headers.get("host"),
    allowedHosts: process.env.BDS_ALLOWED_HOSTS,
  });
  if (!hostVerdict.ok) return refuse(req, hostVerdict);

  if (!isPublicPath(pathname) && !currentIdentity(req.headers)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "Authentication required.", code: "unauthenticated" },
        { status: 401 },
      );
    }
    const url = new URL("/login", req.nextUrl);
    url.searchParams.set("next", safeNext(pathname + req.nextUrl.search));
    return NextResponse.redirect(url, 302);
  }

  const originVerdict = checkOrigin({
    method: req.method,
    host: req.headers.get("host"),
    origin: req.headers.get("origin"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    allowedHosts: process.env.BDS_ALLOWED_HOSTS,
  });
  if (!originVerdict.ok) return refuse(req, originVerdict);

  if (
    pathname.startsWith("/api/p/") &&
    isReadOnly(req) &&
    req.method !== "GET" &&
    req.method !== "HEAD" &&
    req.method !== "OPTIONS"
  ) {
    return NextResponse.json(
      {
        error:
          "Read Only Mode is enabled. Use the top banner to enable editing for this browser session.",
        code: "read_only",
      },
      { status: 403 },
    );
  }
  return NextResponse.next();
}

export const config = {
  // Everything except build assets; public/ files (icons, screenshots) are
  // static and carry no project data.
  matcher: "/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png).*)",
};
