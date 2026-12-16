// Isolated demo server only; project data is intercepted and never written.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.BDS_TEST_URL;
assert.ok(base, "Set BDS_TEST_URL to an isolated app server");

const bead = (id, title, extra = {}) => ({
  id,
  title,
  status: "open",
  issue_type: "task",
  priority: 2,
  labels: [],
  dependencies: [],
  created_at: "2026-09-01T00:00:00Z",
  updated_at: "2026-09-01T00:00:00Z",
  ...extra,
});
const parent = (id, epicId) => ({ issue_id: id, depends_on_id: epicId, type: "parent-child" });

const closedEpic = bead("closed-epic", "Closed epic", { issue_type: "epic", status: "closed" });
const openChild = bead("open-child", "Open child", { dependencies: [parent("open-child", "closed-epic")] });
const closedChild = bead("closed-child", "Closed child", {
  status: "closed",
  dependencies: [parent("closed-child", "closed-epic")],
});
const beads = [closedEpic, openChild, closedChild];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.setDefaultTimeout(7000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/p/demo/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/beads/stream")) return route.abort();
    if (path.endsWith("/beads")) {
      return route.fulfill({
        json: { beads, meta: { kind: "demo", humanActor: "reviewer", humanAllowlist: ["reviewer"] } },
      });
    }
    return route.fulfill({ json: beads.find((item) => path.endsWith(`/beads/${item.id}`)) ?? {} });
  });

  const epic = () => page.locator('[data-epic-id="closed-epic"]');
  const hideClosed = () => page.getByRole("button", { name: "Hide Closed", exact: true });
  const openChildDetail = async () => {
    await page.getByRole("button", { name: "Board", exact: true }).click();
    await page.locator("article").filter({ hasText: "open-child" }).click();
    await page.getByRole("dialog").waitFor();
    assert.equal(await page.getByTitle("Edit title & description", { exact: true }).count(), 0,
      "read-only detail has no edit control");
    assert.equal(await page.getByTitle("Delete", { exact: true }).count(), 0,
      "read-only detail has no delete control");
    await page.getByRole("dialog").getByRole("button", { name: "Closed epic", exact: true }).click();
    await page.getByText("closed-epic", { exact: true }).last().waitFor();
    assert.equal(await page.getByTitle("Back to open-child", { exact: true }).count(), 1,
      "drawer parent navigation keeps the back trail");
    await page.getByTitle("Close", { exact: true }).click();
  };
  const navigateFromList = async () => {
    await page.getByRole("button", { name: "List", exact: true }).click();
    await page.locator('[role="button"]').filter({ hasText: "open-child" })
      .getByTitle("closed-epic · Closed epic · P2", { exact: true }).click();
    await page.getByRole("heading", { name: "Epics", exact: true }).waitFor();
  };

  await page.goto(`${base}/p/demo`);
  await page.getByRole("heading", { name: "Board", exact: true }).waitFor();
  await openChildDetail();
  await navigateFromList();
  await epic().waitFor();
  assert.equal(await epic().getByRole("button").first().getAttribute("aria-expanded"), "true",
    "focused closed epic expands to reveal children");
  assert.equal(await hideClosed().getAttribute("title"), "Hide closed epics and children",
    "navigating to a closed epic offers the Hide Closed action");
  await hideClosed().click();
  await epic().waitFor({ state: "detached" });

  await page.getByRole("button", { name: "List", exact: true }).click();
  await page.getByRole("button", { name: /^Epics/ }).click();
  await epic().waitFor({ state: "detached" });

  await navigateFromList();
  await epic().waitFor();
  assert.equal(await hideClosed().getAttribute("title"), "Hide closed epics and children",
    "a later parent navigation creates a fresh focus request");
  assert.deepEqual(errors, []);
  console.log("PASS: drawer parent trail, closed epic focus, authoritative hide-closed, no stale focus, repeat navigation, and read-only detail controls");

  // Nested epics: top > mid (closed) > deep > deep-task, plus top-task.
  const top = bead("top", "Top epic", { issue_type: "epic" });
  const mid = bead("mid", "Mid epic", { issue_type: "epic", status: "closed", dependencies: [parent("mid", "top")] });
  const deep = bead("deep", "Deep epic", { issue_type: "epic", dependencies: [parent("deep", "mid")] });
  const deepTask = bead("deep-task", "Deep task", { dependencies: [parent("deep-task", "deep")] });
  const topTask = bead("top-task", "Top task", { dependencies: [parent("top-task", "top")] });
  beads.splice(0, beads.length, top, mid, deep, deepTask, topTask);

  const card = (id) => page.locator(`[data-epic-id="${id}"]`);
  const subtitle = () => page.getByText(/epics · progress/);
  await page.goto(`${base}/p/demo?view=epics`);
  await card("top").waitFor();

  // Hide closed is on by default: mid hides, and deep moves up under top.
  assert.equal(await page.locator("[data-epic-id]").count(), 1, "only top is a card until it opens");
  assert.match(await subtitle().textContent(), /^2 of 3 epics/, "the header counts epics only");
  await card("top").getByTitle("Show children", { exact: true }).first().click();
  await card("top").locator('[data-epic-id="deep"]').waitFor();
  assert.equal(await card("mid").count(), 0, "a closed epic hides");
  assert.equal(await card("deep").count(), 1, "each epic renders once");

  // With closed shown, deep sits inside mid inside top.
  await page.getByRole("button", { name: "Show Closed", exact: true }).click();
  await card("top").locator('[data-epic-id="mid"]').waitFor();
  await card("mid").getByTitle("Show children", { exact: true }).first().click();
  await card("mid").locator('[data-epic-id="deep"]').waitFor();
  assert.match(await subtitle().textContent(), /^3 epics/, "all three epics count when closed show");

  // A jump to the deepest epic opens every epic above it, and they stay open.
  await page.goto(`${base}/p/demo?view=list`);
  await page.locator('[role="button"]').filter({ hasText: "deep-task" })
    .getByTitle("deep · Deep epic · P2", { exact: true }).click();
  await page.getByRole("heading", { name: "Epics", exact: true }).waitFor();
  await card("deep").waitFor();
  await page.waitForTimeout(2000);
  assert.equal(await card("deep").isVisible(), true, "the jumped-to epic stays on screen after the jump");
  assert.equal(await card("top").locator('[data-epic-id="deep"]').count(), 1, "the target sits inside its ancestors");
  assert.deepEqual(errors, []);
  console.log("PASS: nested epics render once, hide closed lifts open sub-epics, header counts epics, a jump opens every ancestor");
} finally {
  await browser.close();
}
