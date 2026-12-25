// Proves R4: config and attachments live under BDS_DATA_DIR and survive a
// restart (which also rebuilds the generated workspaces). Run after
// `npm run build`, with the Dolt fixture from `.research/self-host-fixture.sh`:
//   node scripts/test-data-dir.mjs              # both modes
//   node scripts/test-data-dir.mjs attachment   # R4/S1: an image still loads
//   node scripts/test-data-dir.mjs settings     # R4/S2: the actor is still set
// Override the fixture with BDS_TEST_DOLT_HOST, BDS_TEST_DOLT_PORT,
// BDS_TEST_DOLT_USER and BDS_TEST_DOLT_PASSWORD.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextBin = path.join(repo, "node_modules", "next", "dist", "bin", "next");

const mode = process.argv[2] ?? "";
assert.ok(
  ["", "attachment", "settings"].includes(mode),
  `Use "attachment", "settings" or no mode, not "${mode}"`,
);

const fixture = {
  host: process.env.BDS_TEST_DOLT_HOST ?? "127.0.0.1",
  port: Number(process.env.BDS_TEST_DOLT_PORT ?? "13307"),
  user: process.env.BDS_TEST_DOLT_USER ?? "root",
  password: process.env.BDS_TEST_DOLT_PASSWORD ?? "",
};

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bds-data-dir-"));
const configHome = fs.mkdtempSync(path.join(os.tmpdir(), "bds-data-xdg-"));
const running = new Set();

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

async function waitForProjects(server) {
  let last = "no response";
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.child.exitCode !== null) {
      throw new Error(`next start exited early (${server.child.exitCode})`);
    }
    try {
      const res = await fetch(`${server.base}/api/projects`);
      if (res.status === 200) {
        const body = await res.json();
        if (body.projects?.some((project) => project.id === "alpha")) return;
        last = "alpha not listed";
      } else {
        last = `${res.status}`;
      }
    } catch (error) {
      last = error.message;
    }
    await delay(500);
  }
  throw new Error(
    `server did not become ready: ${last}. Is the fixture up? Run: bash .research/self-host-fixture.sh`,
  );
}

async function waitForDescriptor() {
  const metadata = path.join(dataDir, "workspaces", "alpha", ".beads", "metadata.json");
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (fs.existsSync(metadata)) return;
    await delay(100);
  }
  throw new Error("alpha's workspace descriptor was not generated");
}

async function launch() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let log = "";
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
        BDS_AUTH_MODE: "none",
        BDS_ALLOW_INSECURE: "1",
        BDS_ACTOR: "data-dir-test",
        BEADS_ACTOR: "data-dir-test",
        XDG_CONFIG_HOME: configHome,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (chunk) => (log += chunk));
  child.stderr.on("data", (chunk) => (log += chunk));
  const exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  const server = { child, base, exited, log: () => log };
  running.add(server);
  try {
    await waitForProjects(server);
    await waitForDescriptor();
  } catch (error) {
    console.error(log.slice(-3000));
    throw error;
  }
  return server;
}

async function stop(server) {
  server.child.kill("SIGTERM");
  await Promise.race([server.exited, delay(5000)]);
  if (server.child.exitCode === null) server.child.kill("SIGKILL");
  if (server.child.exitCode === null) await server.exited;
  running.delete(server);
}

async function restart(server) {
  await stop(server);
  // Boot deletes workspaces; mimic that so a leftover descriptor cannot mask a loss.
  fs.rmSync(path.join(dataDir, "workspaces"), { recursive: true, force: true });
  return launch();
}

// 1x1 transparent PNG, valid enough for the MIME check and a byte comparison.
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function attachment() {
  let server = await launch();

  const beadId = "restart-beacon";
  const form = new FormData();
  form.append("beadId", beadId);
  form.append("file", new File([PIXEL_PNG], "pixel.png", { type: "image/png" }));
  const upload = await fetch(`${server.base}/api/p/alpha/attachments`, {
    method: "POST",
    body: form,
  });
  const uploadText = await upload.text();
  assert.equal(upload.status, 201, uploadText);
  const { url } = JSON.parse(uploadText);
  assert.match(
    url,
    new RegExp(`^/api/p/alpha/attachments/${beadId}/[^/]+-pixel\\.png$`),
    `attachment URL shape changed: ${url}`,
  );

  const stored = path.join(dataDir, "attachments", "alpha", beadId, decodeURIComponent(url.split("/").pop()));
  assert.ok(fs.existsSync(stored), `upload must land under BDS_DATA_DIR/attachments: ${stored}`);
  assert.equal(
    fs.existsSync(path.join(dataDir, "workspaces", "alpha", ".beads", "attachments")),
    false,
    "attachments must not live in the generated workspace",
  );

  server = await restart(server);
  const fetched = await fetch(server.base + url);
  assert.equal(fetched.status, 200, "the image still loads after a restart");
  assert.equal(fetched.headers.get("content-type"), "image/png");
  assert.ok(
    Buffer.from(await fetched.arrayBuffer()).equals(PIXEL_PNG),
    "the fetched image is the uploaded bytes",
  );

  await stop(server);
  console.log("PASS data dir (attachment): the upload survives a restart and workspace rebuild");
}

async function settings() {
  let server = await launch();

  const saved = await fetch(`${server.base}/api/config`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ humanActor: "restart-actor" }),
  });
  const savedText = await saved.text();
  assert.equal(saved.status, 200, savedText);
  assert.equal(JSON.parse(savedText).humanActor, "restart-actor");

  const file = path.join(dataDir, "config.json");
  assert.ok(fs.existsSync(file), "config.json must be under BDS_DATA_DIR");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, "config.json is owner-only");
  assert.equal(
    fs.existsSync(path.join(configHome, "bead-me-up-scotty", "config.json")),
    false,
    "nothing is written to the old OS config dir",
  );

  server = await restart(server);
  const after = await fetch(`${server.base}/api/config`);
  assert.equal(after.status, 200);
  const body = await after.json();
  assert.equal(body.humanActor, "restart-actor", "the saved actor survives a restart");

  await stop(server);
  console.log("PASS data dir (settings): the saved actor survives a restart");
}

try {
  if (mode !== "settings") await attachment();
  if (mode !== "attachment") await settings();
} finally {
  for (const server of running) {
    if (server.child.exitCode === null) server.child.kill("SIGKILL");
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(configHome, { recursive: true, force: true });
}
