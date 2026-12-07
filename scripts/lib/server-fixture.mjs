// Starts the built app against the local Dolt fixture for the Playwright
// scripts. Run: node scripts/lib/server-fixture.mjs, export the printed
// SCOTTY_TEST_URL and BDS_TEST_DATA_DIR, then run each script in its own
// process. It starts read-only (the scripts unlock per browser) with auth off.
// Ctrl+C stops the server and deletes its temp BDS_DATA_DIR.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mysql from "mysql2/promise";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const nextBin = path.join(repo, "node_modules", "next", "dist", "bin", "next");

/** The Dolt fixture from `.research/self-host-fixture.sh`. Override per run. */
export const fixture = {
  host: process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1",
  port: Number(process.env.BDS_TEST_DOLT_PORT ?? "13307"),
  user: process.env.BDS_TEST_DOLT_USER ?? "root",
  password: process.env.BDS_TEST_DOLT_PASSWORD ?? "",
};

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Fail early with the fixture command, rather than after a Next start timeout. */
export async function assertFixture() {
  let db;
  try {
    db = await mysql.createConnection({ ...fixture, connectTimeout: 3000 });
    await db.query("SHOW DATABASES");
  } catch (error) {
    throw new Error(
      `Cannot reach the Dolt fixture at ${fixture.host}:${fixture.port} as "${fixture.user}". ` +
        `Start it with: bash .research/self-host-fixture.sh. Server said: ${error.message}`,
    );
  } finally {
    if (db) await db.end();
  }
}

async function freePort() {
  for (;;) {
    const port = await new Promise((resolve, reject) => {
      const server = net.createServer();
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        server.close(() => resolve(address.port));
      });
      server.on("error", reject);
    });
    if (port !== 3000) return port;
  }
}

function authEnv(options) {
  if (options.auth === "password") {
    return {
      BDS_AUTH_MODE: "password",
      BDS_AUTH_PASSWORD: options.password,
      BDS_SESSION_SECRET: options.sessionSecret,
    };
  }
  return { BDS_AUTH_MODE: "none", BDS_ALLOW_INSECURE: "1" };
}

async function waitForReady({ child, base, auth, dataDir, output }) {
  let last = "no response";
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`next start exited early (${child.exitCode})\n${output().slice(-3000)}`);
    }
    try {
      // /api/projects proves discovery ran in auth-off mode. Password mode
      // serves /login first; its boot still writes the same descriptors.
      const res = await fetch(`${base}${auth === "password" ? "/login" : "/api/projects"}`);
      if (res.status === 200) {
        const metadata = path.join(dataDir, "workspaces", "alpha", ".beads", "metadata.json");
        for (let spin = 0; spin < 100; spin += 1) {
          if (fs.existsSync(metadata)) return;
          await delay(100);
        }
        last = "alpha descriptor missing";
      } else {
        last = `${res.status}`;
      }
    } catch (error) {
      last = error.message;
    }
    await delay(500);
  }
  throw new Error(
    `server did not become ready: ${last}. Is the fixture up with its alpha database? ` +
      `Run: bash .research/self-host-fixture.sh\n${output().slice(-3000)}`,
  );
}

/**
 * Start one `next start` against the fixture. Returns the base URL, the temp
 * data dir, and `stop()`. `readOnly` defaults to true because the regression
 * scripts assume an isolated server whose writes are off until a session
 * unlocks editing.
 */
export async function startServer(options = {}) {
  const auth = options.auth ?? "none";
  const readOnly = options.readOnly ?? true;
  const actor = options.actor ?? "fixture-test";
  const dataDir = options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "bds-fixture-data-"));
  const ownsDataDir = !options.dataDir;
  const port = options.port ?? (await freePort());
  const base = `http://127.0.0.1:${port}`;

  await assertFixture();

  const child = spawn(
    process.execPath,
    [nextBin, "start", repo, "-p", String(port), "-H", "127.0.0.1"],
    {
      cwd: repo,
      env: {
        ...process.env,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        BDS_DOLT_HOST: fixture.host,
        BDS_DOLT_PORT: String(fixture.port),
        BDS_DOLT_USER: fixture.user,
        BEADS_DOLT_PASSWORD: fixture.password,
        BDS_DATA_DIR: dataDir,
        BDS_ACTOR: actor,
        BEADS_ACTOR: actor,
        ...(readOnly ? { SCOTTY_READ_ONLY: "1" } : {}),
        ...authEnv(options),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  const stop = async () => {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([exited, delay(5000)]);
      if (child.exitCode === null) child.kill("SIGKILL");
      await Promise.race([exited, delay(2000)]);
    }
    if (ownsDataDir) fs.rmSync(dataDir, { recursive: true, force: true });
  };

  try {
    await waitForReady({ child, base, auth, dataDir, output: () => output });
  } catch (error) {
    await stop();
    throw error;
  }

  return { base, port, dataDir, child, output: () => output, stop };
}

function isMain() {
  return Boolean(process.argv[1]) &&
    pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

if (isMain()) {
  const server = await startServer({ auth: "none", readOnly: true });
  const env = [
    `SCOTTY_TEST_URL=${server.base}`,
    `BDS_TEST_DATA_DIR=${server.dataDir}`,
    `BDS_TEST_DOLT_HOST=${fixture.host}`,
    `BDS_TEST_DOLT_PORT=${fixture.port}`,
    `BDS_TEST_DOLT_USER=${fixture.user}`,
  ];
  console.log("# bds fixture app: auth off, read-only until a session unlocks it.");
  console.log("# Stop it with Ctrl+C; the temp data dir is deleted.");
  for (const line of env) console.log(`export ${line}`);
  await new Promise((resolve) => {
    const shutdown = () => {
      server.stop().then(resolve, resolve);
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}
