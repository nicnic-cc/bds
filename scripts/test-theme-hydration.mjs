import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const base=process.env.SCOTTY_TEST_URL;
assert.ok(base,'Set SCOTTY_TEST_URL to an isolated development server');
const browser=await chromium.launch();
// The theme toggle lives in the command palette now. The page paints the
// default dark theme before hydration, so retry the shortcut until its
// handler is live instead of assuming the first key press lands.
async function openPalette(page) {
 for (let attempt=0; attempt<20; attempt++) {
  if (await page.locator('[cmdk-root]').count()) return;
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(150);
 }
 await page.locator('[cmdk-root]').waitFor();
}
const toggleItem=page=>page.locator('[cmdk-root] [cmdk-item]').filter({hasText:/^Toggle theme/});
try {
 const page=await browser.newPage();
 const errors=[];
 page.on('console',msg=>{if(msg.type()==='error') errors.push(msg.text());});
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  if(!localStorage.getItem('theme-test-seeded')) {
   localStorage.setItem('bmus.theme.alpha','dark');
   localStorage.setItem('theme-test-seeded','true');
  }
 });
 await page.goto(`${base}/p/alpha?view=epics`);
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
 await page.reload();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
 assert.deepEqual(errors,[], 'saved dark theme must hydrate without console errors');
 await openPalette(page);
 await toggleItem(page).click();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
 await page.reload();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
 assert.equal(await page.evaluate(()=>localStorage.getItem('bmus.theme.alpha')),'light');
 assert.deepEqual(errors,[]);
 console.log('PASS: saved dark theme hydration, reload, palette toggle, and persistence');
} finally { await browser.close(); }
