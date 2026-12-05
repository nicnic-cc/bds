import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.SCOTTY_TEST_URL;
assert.ok(base, "SCOTTY_TEST_URL is required; use an isolated upstream fixture server");
const browser = await chromium.launch({
  executablePath: process.env.SCOTTY_BROWSER_EXECUTABLE || undefined,
});
const errors = [];

async function assertNoPageOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.ok(dimensions.scroll <= dimensions.client, `${label} page overflow: ${JSON.stringify(dimensions)}`);
}

async function assertSheetClosed(page, label, { expectFocus = true } = {}) {
  await page.getByRole("heading", { name: "Project and view navigation", exact: true }).waitFor({ state: "detached" });
  await page.locator('[data-slot="sheet-content"]').waitFor({ state: "detached" });
  await page.locator('[data-slot="sheet-overlay"]').waitFor({ state: "detached" });
  if (expectFocus) {
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
      "Open navigation and project menu",
      `${label} focus must return to Menu`,
    );
  }
}

async function mobileCheck(width) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${width}px: ${error.message}`));
  await page.route("**/api/p/demo/beads", (route) =>
    route.fulfill({
      json: {
        beads: [],
        meta: { kind: "bd", humanActor: "reviewer", humanAllowlist: ["reviewer"], pollIntervalMs: 300000 },
      },
    }),
  );
  await page.route("**/api/p/demo/doctor", (route) =>
    route.fulfill({
      json: {
        kind: "bd",
        ok: true,
        version: "1.3.4",
        repoPath: "/tmp/fixture",
        message: "bd fixture",
        project: { id: "demo", name: "demo", path: "/tmp/fixture" },
        config: {
          humanActor: "reviewer",
          humanAllowlist: ["reviewer"],
          pollIntervalMs: 300000,
          archiveMode: "label",
          archiveLabel: "archived",
        },
      },
    }),
  );
  try {
    const firstLoad = page.waitForResponse(
      (r) => r.url().includes("/api/p/demo/beads") && r.request().method() === "GET",
    );
    await page.goto(`${base}/p/demo`, { waitUntil: "domcontentloaded" });
    await firstLoad;
    const menu = page.locator('button[aria-label="Open navigation and project menu"]');
    await menu.waitFor();
    assert.equal(await menu.isVisible(), true, `${width}px Menu trigger must be visible`);
    await assertNoPageOverflow(page, `${width}px initial`);

    const bodyLockBaseline = await page.evaluate(() => document.body.style.overflow);
    await menu.click();
    await page.getByRole("heading", { name: "Project and view navigation", exact: true }).waitFor();
    await page.setViewportSize({ width: 1280, height: 844 });
    await assertSheetClosed(page, `${width}px → 1280px resize`, { expectFocus: false });
    assert.equal(
      await page.evaluate(() => document.body.style.overflow),
      bodyLockBaseline,
      `${width}px → 1280px resize must restore the body lock baseline`,
    );
    await page.setViewportSize({ width, height: 844 });
    await menu.waitFor({ state: "visible" });
    assert.equal(await menu.isVisible(), true, `${width}px Menu must be visible after returning from desktop`);
    assert.equal(
      await page.getByRole("heading", { name: "Project and view navigation", exact: true }).count(),
      0,
      `${width}px Sheet must remain closed after returning from desktop`,
    );

    await menu.click();
    await page.getByRole("heading", { name: "Project and view navigation", exact: true }).waitFor();
    await page.locator("nav").getByRole("link", { name: "Home", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await assertSheetClosed(page, `${width}px Home navigation`, { expectFocus: false });
    const reloaded = page.waitForResponse(
      (r) => r.url().includes("/api/p/demo/beads") && r.request().method() === "GET",
    );
    await page.goto(`${base}/p/demo`, { waitUntil: "domcontentloaded" });
    await reloaded;
    await menu.waitFor();

    // The wordmark in the mobile header is the one-tap route home.
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await page.waitForURL((url) => url.pathname === "/");
    const reloadedAgain = page.waitForResponse(
      (r) => r.url().includes("/api/p/demo/beads") && r.request().method() === "GET",
    );
    await page.goto(`${base}/p/demo`, { waitUntil: "domcontentloaded" });
    await reloadedAgain;
    await menu.waitFor();

    await menu.click();
    await page.getByRole("button", { name: "List", exact: true }).click();
    await assertSheetClosed(page, `${width}px view navigation`);

    await menu.click();
    await page.keyboard.press("Escape");
    await assertSheetClosed(page, `${width}px Escape`);

    await menu.click();
    await page.mouse.click(width - 4, 300);
    await assertSheetClosed(page, `${width}px backdrop`);

    await menu.click();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByText(/open the mobile Menu to switch projects/i).waitFor();
  } finally {
    await context.close();
  }
}

async function desktopCheck() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`desktop: ${error.message}`));
  try {
    await page.goto(`${base}/p/demo`, { waitUntil: "domcontentloaded" });
    const sidebars = page.locator("aside");
    // At DOMContentLoaded the aside can still measure 0px wide; wait for layout.
    await page.waitForFunction(() => document.querySelector("aside")?.getBoundingClientRect().width > 0);
    assert.equal(await sidebars.count(), 1, "desktop must render one Sidebar");
    const desktopSidebar = await sidebars.first().evaluate((element) => {
      const style = getComputedStyle(element);
      return { display: style.display, width: Math.round(element.getBoundingClientRect().width) };
    });
    assert.equal(desktopSidebar.display, "flex", "desktop Sidebar must be CSS-visible");
    assert.equal(desktopSidebar.width, 228, "desktop Sidebar width must remain 228px");
    assert.equal(
      await page.locator('button[aria-label="Open navigation and project menu"]').isVisible(),
      false,
      "desktop Menu trigger must be hidden",
    );
    const home = page.locator("aside nav").getByRole("link", { name: "Home", exact: true });
    assert.equal(await home.isVisible(), true, "desktop Sidebar must show Home");
    await home.click();
    await page.waitForURL((url) => url.pathname === "/");
  } finally {
    await context.close();
  }
}

try {
  await mobileCheck(390);
  await mobileCheck(320);
  await desktopCheck();
  assert.deepEqual(errors, [], "browser page errors");
  console.log("PASS: demo mobile Sheet navigation at 390px and 320px, resize closure/body-lock restoration, Home/view navigation, Escape/backdrop closure, Settings guidance, desktop Sidebar");
} finally {
  await browser.close();
}
