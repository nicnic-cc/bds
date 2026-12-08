// Browser repro test for the Epics empty state (F3): every epic is closed and
// hidden, so the screen must say "0 of 2 epics", not "No epics yet".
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
  title: `Epic ${id}`,
  status: "closed",
  issue_type: "epic",
  priority: 1,
  labels: [],
  dependencies: [],
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
  ...extra,
});
const beads = [bead("epic-a"), bead("epic-b")];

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
  await check("F3 closed hidden epics show the filtered count, not the empty state", async () => {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
    page.setDefaultTimeout(10000);
    try {
      await page.route("**/api/viewer-mode", (route) => route.fulfill({ json: { readOnly: true } }));
      await page.route("**/api/p/alpha/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith("/beads/stream")) return route.abort();
        if (path.endsWith("/beads")) return route.fulfill({ json: { beads, meta } });
        return route.fulfill({ json: {} });
      });

      await page.goto(`${base}/p/alpha?view=epics`);
      await page.getByRole("heading", { name: "Epics", exact: true }).waitFor();
      await page.waitForTimeout(500);

      const main = await page.locator("main").innerText();
      assert.match(main, /0 of 2 epics/,
        "control: the subtitle counts every epic while the closed ones are hidden");
      assert.equal(await page.getByText(/No epics yet/).count(), 0,
        "a project with two closed epics must not render the “No epics yet” empty state");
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
console.log("PASS: closed hidden epics keep the filtered count and suppress the empty state");
