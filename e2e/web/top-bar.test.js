/**
 * The top bar in a small window: it compacts as what's in it needs (top-bar-fit.ts), and the window's buttons stay in
 * the corner whatever the window's width, the language or the player's name.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

after(stop);

/** tauri.conf.json's minWidth, and on past where a long name goes back in the bar. */
const WIDTHS = [760, 800, 860, 900, 960, 1000, 1060, 1100, 1200, 1280, 1600];

const measure = (page) =>
  page.evaluate(() => {
    const shell = document.querySelector(".shell");
    const bar = document.querySelector(".topbar");
    return {
      past: shell.scrollWidth - shell.clientWidth,
      closeShows: document.querySelector(".close-window").getBoundingClientRect().right <= innerWidth + 0.5,
      level: Number(bar.dataset.compact ?? 0),
      overflows: "overflows" in bar.dataset,
    };
  });

/** Every width, narrowest first, as the window's dragged. The level at each. */
async function acrossWidths(page, name) {
  const levels = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 700 });
    // The bar's fitted before the frame paints: two frames and it's settled.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const at = await measure(page);
    assert.equal(at.past, 0, `${name} at ${width}: nothing scrolls sideways`);
    assert.equal(at.overflows, false, `${name} at ${width}: it fits`);
    assert.equal(at.closeShows, true, `${name} at ${width}: Close is on the screen`);
    levels.push(at.level);
  }
  return levels;
}

for (const language of ["en", "de"]) {
  test(`in ${language}, the bar fits every width with the window's buttons in sight`, async () => {
    const opened = await openApp({ state: { settings: { language } } });
    try {
      const levels = await acrossWidths(opened.page, language);
      assert.equal(levels.at(-1), 0, "a wide window isn't compacted");
      await opened.page.setViewportSize({ width: 760, height: 700 });
      const signIn = opened.page.locator(".account button");
      await opened.until(async () => (await signIn.evaluate((b) => b.offsetHeight)) < 40);
    } finally {
      await opened.close();
    }
  });
}

for (const language of ["en", "de"]) {
  test(`in ${language}, a wider window never compacts the bar more than a narrower one`, async () => {
    const opened = await openApp({ state: { settings: { language } } });
    const { page } = opened;
    try {
      // As the bar is, then with room taken as by one and two more buttons (Announcements, once there are any).
      for (const extra of [0, 62, 124]) {
        await page.evaluate((extra) => {
          document.querySelector(".top-bar-spare")?.remove();
          const spare = document.createElement("span");
          spare.className = "top-bar-spare";
          spare.style.cssText = `flex: none; width: ${extra}px; margin-left: -28px`;
          document.querySelector(".topbar nav").after(spare);
        }, extra);
        let last = { width: 0, level: Infinity };
        for (let width = 760; width <= 1300; width += 10) {
          await page.setViewportSize({ width, height: 700 });
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          const { level } = await measure(page);
          assert.ok(level <= last.level, `${extra}px more: level ${level} at ${width}, but ${last.level} at ${last.width}`);
          last = { width, level };
        }
      }
    } finally {
      await opened.close();
    }
  });
}

test("a long name leaves the bar when it doesn't fit, and is in the account's menu instead", async () => {
  const name = "A rather long player name here";
  // With Show button names on: off, the account's button is its icon alone, its name only in its menu.
  const opened = await openApp({ state: { settings: { language: "de", topBarNames: true } } });
  const { page } = opened;
  try {
    await page.locator(".account button").click();
    const dialog = page.locator('[role="dialog"]');
    await dialog.waitFor();
    // Over to creating an account, in whatever words: the form's last plain button.
    await dialog.locator('form > button[type="button"]').last().click();
    await dialog.locator('input[autocomplete="new-password"]').waitFor();
    await dialog.locator('input[autocomplete="username"]').fill(name);
    await dialog.locator('input[autocomplete="new-password"]').fill("a password for the test");
    await dialog.locator("button.primary").click();
    const account = page.locator(".account-button");
    await account.waitFor();

    await acrossWidths(page, "signed in");
    await page.setViewportSize({ width: 1000, height: 700 });
    await opened.until(async () => (await measure(page)).level > 1);
    await account.click();
    await page.locator(".account-menu-name").getByText(name).waitFor();
    await page.keyboard.press("Escape");

    await page.setViewportSize({ width: 1600, height: 700 });
    await opened.until(async () => (await measure(page)).level === 0);
    await account.getByText(name).waitFor();
  } finally {
    await opened.close();
  }
});

test("the window's buttons stay in the corner of a bar still too wide", async () => {
  const opened = await openApp({ state: { settings: { language: "de" } } });
  const { page } = opened;
  try {
    await page.setViewportSize({ width: 760, height: 700 });
    // More in the bar than any language has: past what compacting can make room for.
    await page.evaluate(() => {
      const spare = document.createElement("span");
      spare.style.cssText = "flex: none; width: 400px";
      document.querySelector(".topbar nav").after(spare);
    });
    await opened.until(async () => (await measure(page)).overflows);
    const at = await measure(page);
    assert.ok(at.past > 0, "the bar scrolls sideways");
    assert.equal(at.closeShows, true);
    await page.evaluate(() => document.querySelector(".shell").scrollTo(10000, 0));
    assert.equal((await measure(page)).closeShows, true, "and when scrolled to its end");
  } finally {
    await opened.close();
  }
});

test("with all top bar buttons enabled, crowded narrow windows fold extra buttons into the More overflow menu without overlapping window controls", async () => {
  const now = Date.now();
  const opened = await openApp({
    width: 640,
    height: 700,
    state: {
      library: [{ id: "entry_test-port", slug: "test-port", addedAt: now - 1000 }],
      installs: { "entry_test-port": { dir: "/apps/test-port", version: "0.9.0", installedAt: now - 2000, executables: ["test-port"] } },
      settings: { topBarHidden: [], topBarColor: "acrylic", topBarPageNames: true },
    },
  });
  const { page } = opened;
  try {
    await page.locator(".topbar").waitFor();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    const checkNoOverlap = async (label) => {
      const state = await page.evaluate(() => {
        const bar = document.querySelector(".topbar");
        const shell = document.querySelector(".shell");
        const wc = document.querySelector(".window-controls").getBoundingClientRect();
        const visible = [...bar.querySelectorAll(":scope > button, :scope > .account, :scope > .layout-tabs")]
          .filter((el) => el.getClientRects().length > 0 && !el.classList.contains("brand"))
          .map((el) => el.getBoundingClientRect());
        return {
          past: shell.scrollWidth - shell.clientWidth,
          hasOverflow: "hasOverflow" in bar.dataset,
          overflows: "overflows" in bar.dataset,
          wcLeft: wc.left,
          wcRight: wc.right,
          maxRight: Math.max(0, ...visible.map((r) => r.right)),
        };
      });
      assert.equal(state.past, 0, `${label}: no horizontal scroll`);
      assert.equal(state.overflows, false, `${label}: no uncontained overflow`);
      assert.ok(state.maxRight <= state.wcLeft + 0.5, `${label}: buttons (${state.maxRight}) never overlap window controls (${state.wcLeft})`);
      assert.ok(state.wcRight <= (await page.evaluate(() => innerWidth)) + 0.5, `${label}: window controls stay in viewport`);
      return state;
    };

    // At 640px with all buttons enabled, extra buttons fold into the More (`···`) menu.
    const narrow = await checkNoOverlap("640px crowded");
    assert.equal(narrow.hasOverflow, true, "More button appears when crowded at 640px");
    const moreBtn = page.locator(".topbar .topbar-more");
    assert.equal(await moreBtn.isVisible(), true);
    assert.equal(await page.locator(".topbar button[aria-label='Settings']").isVisible(), true, "Settings stays pinned in the bar");

    // Clicking More opens the overflow menu and lets the user act on an overflowed button end-to-end.
    await moreBtn.click();
    const menu = page.locator(".top-bar-overflow-menu");
    await menu.waitFor();
    const muteItem = menu.locator('[data-overflow-action="sound"]');
    await muteItem.waitFor();
    await muteItem.click();
    await menu.waitFor({ state: "detached" });

    // Re-opening More reflects the updated muted state.
    await moreBtn.click();
    await menu.waitFor();
    await menu.getByRole("menuitem", { name: "Unmute sound" }).waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });

    // Widening to 760px and 1280px restores buttons into the bar and hides More with zero overlap.
    for (const width of [760, 960, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const wide = await checkNoOverlap(`${width}px crowded`);
      assert.equal(wide.hasOverflow, false, `More button hides once everything fits at ${width}px`);
    }
    assert.equal(await page.locator(".topbar .sound-button").getAttribute("aria-pressed"), "true", "mute state toggled from overflow menu persists on the restored bar button");
  } finally {
    await opened.close();
  }
});
