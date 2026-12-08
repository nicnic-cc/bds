// Browser repro tests for the navigation shell: URL-seeded drawer (H2),
// command-palette theme toggle under storage failure (H3), and Settings loading
// after a doctor failure (G3). Every project request is intercepted.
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
  async function newPage({ beads = [bead("alpha")], doctor = false, home = null } = {}) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: { readOnly: true } }));
    await page.route("**/api/p/alpha/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/beads/stream")) return route.abort();
      if (doctor && path.endsWith("/doctor")) {
        return route.fulfill({ status: 500, json: { error: "doctor unavailable" } });
      }
      if (path.endsWith("/beads")) return route.fulfill({ json: { beads, meta } });
      return route.fulfill({ json: {} });
    });
    if (home) await page.route("**/api/home", (route) => route.fulfill({ json: home }));
    return { page, errors };
  }

  await check("H2 client-side push to ?bead= keeps the bead and opens the drawer", async () => {
    const home = {
      generatedAt: new Date().toISOString(),
      projects: [{ id: "alpha", name: "Alpha", projectId: "alpha", healthy: true, dueCount: 1 }],
      due: [{
        projectId: "alpha",
        projectName: "Alpha",
        id: "alpha",
        title: "Task alpha",
        priority: 1,
        issueType: "task",
        deferUntil: new Date(Date.now() - 3_600_000).toISOString(),
      }],
      activity: [],
      errors: [],
    };

    // Control: a direct URL load already seeds the drawer from ?bead=.
    const control = await newPage({ home });
    try {
      await control.page.goto(`${base}/p/alpha?bead=alpha`);
      await control.page.getByRole("dialog").waitFor();
      assert.equal(new URL(control.page.url()).searchParams.get("bead"), "alpha",
        "control: a direct ?bead= URL keeps the parameter");
    } finally {
      await control.page.close();
    }

    const { page } = await newPage({ home });
    try {
      await page.goto(`${base}/p/alpha`);
      await page.getByRole("heading", { name: "Board", exact: true }).waitFor();
      await page.locator('[data-keyboard-bead-id="alpha"]').first().waitFor();
      assert.equal(await page.locator('[data-keyboard-bead-id="alpha"]').count(), 1,
        "control: the intercepted project renders its bead");

      await page.locator("nav").getByRole("link", { name: "Home", exact: true }).click();
      await page.getByRole("heading", { name: "Due", exact: true }).waitFor();
      assert.equal(new URL(page.url()).pathname, "/", "control: Home navigates to the dashboard");

      await page.getByRole("link", { name: /Task alpha/ }).click();
      await page.waitForTimeout(500);

      assert.equal(new URL(page.url()).searchParams.get("bead"), "alpha",
        "the URL must keep ?bead= after a client-side push from the home dashboard");
      await page.getByRole("dialog").waitFor({ timeout: 2000 });
    } finally {
      await page.close();
    }
  });

  await check("H3 Toggle theme closes the palette when localStorage writes throw", async () => {
    const { page, errors } = await newPage();
    await page.addInitScript(() => {
      Storage.prototype.setItem = function setItem() {
        throw new DOMException("storage is disabled", "QuotaExceededError");
      };
    });
    try {
      await page.goto(`${base}/p/alpha`);
      await page.getByRole("heading", { name: "Board", exact: true }).waitFor();

      for (let attempt = 0; attempt < 20; attempt++) {
        if (await page.locator("[cmdk-root]").count()) break;
        await page.keyboard.press("Control+k");
        await page.waitForTimeout(150);
      }
      assert.equal(await page.locator("[cmdk-root]").count(), 1, "control: the palette opens");

      await page.locator("[cmdk-root] [cmdk-item]").filter({ hasText: /^Toggle theme/ }).click();
      await page.waitForTimeout(500);

      assert.equal(await page.locator("[cmdk-root]").count(), 0,
        "a failing theme save must still close the command palette");
      assert.deepEqual(errors, [], "a failing theme save must not raise an uncaught page error");
    } finally {
      await page.close();
    }
  });

  await check("G3 Settings shows an error after the doctor request fails", async () => {
    const { page } = await newPage({ doctor: true });
    try {
      await page.goto(`${base}/p/alpha?view=settings`);
      await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      await page.getByRole("button", { name: "Disable read-only mode" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "Disable read-only mode" }).count(), 1,
        "control: the Settings page renders its session controls");

      let stillLoading = true;
      try {
        await page.getByText("Loading…", { exact: true }).waitFor({ state: "detached", timeout: 10000 });
        stillLoading = false;
      } catch {
        // Timed out: the placeholder is still there, which the assertion reports.
      }
      assert.equal(stillLoading, false,
        "Settings must not show “Loading…” indefinitely when the doctor request fails");
      assert.match(await page.locator("main").innerText(), /error|retry|failed|couldn/i,
        "Settings must offer an error or retry message after the doctor request fails");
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
console.log("PASS: navigation shell URL seed, palette theme toggle, and settings failure state");
