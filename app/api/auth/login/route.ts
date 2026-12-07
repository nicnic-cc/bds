import { NextResponse } from "next/server";
import {
  authConfig,
  cookieOptions,
  loginRateLimited,
  operatorActor,
  passwordMatches,
  recordLoginFailure,
  resetLoginFailures,
  safeNext,
  signSession,
  SESSION_COOKIE,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

function readString(body: unknown, key: string): string {
  if (typeof body !== "object" || body === null) return "";
  const value = (body as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

async function readBody(request: Request): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("application/json")) return await request.json();
    const form = await request.formData();
    return { password: form.get("password"), next: form.get("next") };
  } catch {
    return {};
  }
}

export async function POST(request: Request) {
  const config = authConfig();
  if (config.mode !== "password") {
    return NextResponse.json(
      { error: "Password login is not enabled.", code: "auth_mode" },
      { status: 400 },
    );
  }
  // Fail closed rather than compare against an empty password or sign with an
  // empty secret.
  if (!config.password || !config.sessionSecret) {
    console.error(
      "[bds] error password login requires BDS_AUTH_PASSWORD and BDS_SESSION_SECRET; refusing logins.",
    );
    return NextResponse.json(
      { error: "Password login is not configured.", code: "auth_unavailable" },
      { status: 503 },
    );
  }

  const now = Date.now();
  if (loginRateLimited(now)) {
    return NextResponse.json(
      { error: "Too many attempts. Try again later.", code: "rate_limited" },
      { status: 429 },
    );
  }

  const body = await readBody(request);
  const password = readString(body, "password");
  const next = safeNext(readString(body, "next"));

  if (!passwordMatches(password, config.password)) {
    recordLoginFailure(now);
    return NextResponse.json(
      { error: "Invalid credentials.", code: "invalid_credentials" },
      { status: 401 },
    );
  }

  resetLoginFailures();
  const response = NextResponse.json({ ok: true, redirectTo: next });
  response.cookies.set(
    SESSION_COOKIE,
    signSession(operatorActor(), config.sessionSecret, now),
    cookieOptions(request, config),
  );
  return response;
}
