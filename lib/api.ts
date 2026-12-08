import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { BdError } from "./bd";
import { ConfigError } from "./config";
import { EnvError } from "./env";
import { log } from "./log";
import { DoltUnavailableError } from "./projects";

export function ok(data: unknown, init?: number) {
  return NextResponse.json(data, { status: init ?? 200 });
}

export function fail(err: unknown) {
  let response: NextResponse;
  if (err instanceof ZodError) {
    response = NextResponse.json(
      { error: "Invalid input", issues: err.issues, code: "invalid_input" },
      { status: 400 },
    );
  } else if (err instanceof BdError) {
    // A blocked write on a stale schema is a precondition conflict, not a bad
    // request: the client sent nothing wrong and retrying verbatim will work
    // once the DB is migrated. The raw bd output rides along as `detail` so the
    // UI can offer a "show technical details" expander without re-deriving it.
    if (err.code === "schema_migration_required") {
      response = NextResponse.json(
        {
          error: "This project's beads database needs a one-time upgrade.",
          code: err.code,
          detail: err.message,
        },
        { status: 409 },
      );
    } else {
      // parse_error means bd's output drifted from our schema — a server-side
      // integration failure, not a bad client request. A timeout is the same:
      // the request was fine and the server's dependency was too slow.
      const status =
        err.code === "bd_timeout"
          ? 503
          : err.code === "not_found"
            ? 404
            : err.code === "parse_error"
              ? 500
              : 400;
      response = NextResponse.json(
        { error: err.message, code: err.code },
        { status },
      );
    }
  } else if (err instanceof ConfigError) {
    const status =
      err.code === "unknown_project"
        ? 404
        : err.code === "bd_unavailable"
          ? 503
          : 400;
    response = NextResponse.json(
      { error: err.message, code: err.code },
      { status },
    );
  } else if (err instanceof DoltUnavailableError) {
    // The configured server could not be reached. Never answer with an empty
    // project list: the UI must show the outage instead of "no projects".
    response = NextResponse.json(
      { error: "The Dolt server is unreachable.", code: err.code },
      { status: 503 },
    );
  } else if (err instanceof EnvError) {
    response = NextResponse.json(
      { error: err.message, code: err.code },
      { status: 500 },
    );
  } else if (err instanceof SyntaxError) {
    // `request.json()` throws a SyntaxError on malformed JSON. Every route that
    // parses a body can receive one, so map it here rather than per route.
    response = NextResponse.json(
      { error: "Malformed JSON body", code: "invalid_input" },
      { status: 400 },
    );
  } else {
    // An unknown failure can carry internals (a DSN, file paths, bd output).
    // The log keeps the detail; the client gets only the generic message.
    response = NextResponse.json({ error: "Internal error" }, { status: 500 });
  }

  if (response.status >= 500) {
    log.error(`request failed (${response.status})`, err);
  }
  return response;
}
