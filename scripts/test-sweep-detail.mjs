// Browser repro tests for writes from the UI: the create modal accepting the
// archive label (E5) and comma-separated label paste in the drawer (E2).
// Every project request is intercepted; nothing reaches the fixture.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BDS_TEST_URL;
assert.ok(base, "Set BDS_TEST_URL to the isolated test server");

const meta = {
  kind: "demo",
  humanActor: "reviewer",
  humanAllowlist: ["reviewer"],
  pollIntervalMs: 300000,
  archiveMode: "label",
  archiveLabel: "archived",
  timeFormat: "relative",
};
const bead = (id, extra = {}) => ({
  id,
  title: `Task ${id}`,
  status: "open",
  issue_type: "task",
  priority: 1,
  labels: [],
  dependencies: [],
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
  ...extra,
});

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, error: null });
    console.log(`PASS: ${name}`);
  } catch (error) {
    results.push({ name, error });
    console.log(`FAIL: ${name} — ${error.message.split("\n")[0]}`);
  }
}

const browser = await chromium.launch();
try {
  async function writablePage() {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
    page.setDefaultTimeout(10000);
    await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: { readOnly: false } }));
    await page.route("**/api/config", (route) => route.fulfill({
      json: {
        humanActor: meta.humanActor,
        humanAllowlist: meta.humanAllowlist,
        pollIntervalMs: meta.pollIntervalMs,
        archiveMode: meta.archiveMode,
        archiveLabel: meta.archiveLabel,
        timeFormat: meta.timeFormat,
      },
    }));
    return page;
  }

  await check("E5 the create modal omits the configured archive label", async () => {
    const beads = [bead("alpha")];
    const posts = [];
    const page = await writablePage();
    await page.route("**/api/p/alpha/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/beads/stream")) return route.abort();
      if (path.endsWith("/beads") && request.method() === "POST") {
        const body = request.postDataJSON();
        posts.push(body);
        const created = bead("new-1", { title: body.title, labels: body.labels });
        beads.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      if (path.endsWith("/beads")) return route.fulfill({ json: { beads, meta } });
      return route.fulfill({ json: {} });
    });
    try {
      await page.goto(`${base}/p/alpha`);
      await page.getByRole("heading", { name: "Board", exact: true }).waitFor();
      await page.getByRole("button", { name: "New bead" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "New bead" }).count(), 1,
        "control: the writable board offers the create button");

      await page.getByRole("button", { name: "New bead" }).click();
      await page.getByPlaceholder("What needs doing?").fill("Sweep create");
      await page.getByPlaceholder("ui, dnd, m3").fill(meta.archiveLabel);
      await page.getByRole("button", { name: "Create bead" }).click();
      await page.waitForTimeout(1500);

      const last = posts.at(-1);
      assert.ok(
        !last || !(last.labels ?? []).includes(meta.archiveLabel),
        "creating a bead must neither send the archive label nor POST a bead it would hide",
      );
    } finally {
      await page.close();
    }
  });

  await check("E2 pasting comma-separated labels creates three labels", async () => {
    let beads = [bead("alpha")];
    const patches = [];
    const page = await writablePage();
    await page.route("**/api/p/alpha/**", (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/beads/stream")) return route.abort();
      if (path.endsWith("/beads/alpha") && request.method() === "PATCH") {
        const body = request.postDataJSON();
        patches.push(body);
        beads = beads.map((b) => (b.id === "alpha" ? { ...b, ...body } : b));
        return route.fulfill({ json: beads[0] });
      }
      if (path.endsWith("/beads")) return route.fulfill({ json: { beads, meta } });
      return route.fulfill({ json: {} });
    });
    try {
      await page.goto(`${base}/p/alpha?bead=alpha`);
      const dialog = page.getByRole("dialog");
      await dialog.getByText("Task alpha", { exact: true }).waitFor();
      const input = page.getByRole("combobox", { name: "Add label" });
      assert.equal(await input.isVisible(), true, "control: the drawer renders its Labels input");

      await input.fill("ui, dnd, m3");
      await input.press("Enter");
      await page.waitForTimeout(1000);

      const last = patches.at(-1);
      assert.ok(last, "the label edit must reach the server");
      assert.deepEqual(
        [...last.labels].sort(),
        ["dnd", "m3", "ui"],
        "a pasted “ui, dnd, m3” must become three labels, not “ui” plus “dnd, m3”",
      );
    } finally {
      await page.close();
    }
  });
} finally {
  await browser.close();
}

const failures = results.filter((result) => result.error);
assert.equal(failures.length, 0,
  `${failures.length} repro test(s) failed: ${failures.map((f) => f.name).join("; ")}`);
console.log("PASS: the create modal refuses the archive label and label paste splits every comma");
