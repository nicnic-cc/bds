/**
 * One `[bds] <level> <message>` line per event. Info goes to stdout; warn and
 * error go to stderr, so `docker logs` shows both and a log driver can split
 * them. Pass the thrown value to `error` as a second argument: the stack and
 * its cause chain are what an operator needs, and the browser only ever sees a
 * short message.
 *
 * Nothing here logs a password or a secret: callers pass only the fields the
 * spec allows (host, port, data dir, auth mode, count), never parsed settings.
 */
import { writeSync } from "node:fs";

export type LogLevel = "info" | "warn" | "error";

const MAX_CAUSE_DEPTH = 5;

function line(level: LogLevel, message: string): string {
  return `[bds] ${level} ${message}`;
}

function emit(level: LogLevel, message: string): void {
  const text = line(level, message);
  if (level === "info") console.log(text);
  else if (level === "warn") console.warn(text);
  else console.error(text);
}

function stackOf(error: Error): string {
  return error.stack ?? `${error.name}: ${error.message}`;
}

/** The full error, its stack and its cause chain, as one block. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [stackOf(error)];
  let current = (error as { cause?: unknown }).cause;
  for (let depth = 1; current instanceof Error && depth <= MAX_CAUSE_DEPTH; depth += 1) {
    parts.push(`caused by: ${stackOf(current)}`);
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join("\n");
}

export const log = {
  info(message: string): void {
    emit("info", message);
  },

  warn(message: string): void {
    emit("warn", message);
  },

  error(message: string, cause?: unknown): void {
    emit("error", cause === undefined ? message : `${message}: ${describe(cause)}`);
  },

  /**
   * Log and then exit. The write is synchronous because process.exit can drop a
   * buffered pipe write, and a boot failure must leave its reason behind.
   */
  fatal(message: string): void {
    const text = `${line("error", message)}\n`;
    try {
      writeSync(process.stderr.fd, text);
    } catch {
      console.error(text.trimEnd());
    }
  },
};
