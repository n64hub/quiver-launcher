/**
 * The library's Hidden tab counts the cards it lists (issue 761): not an app hidden and then taken out of the library,
 * and a game's ports as one card where Combine same game stacks them (not in the List layout, whose rows it never stacks).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

const state = (settings) => ({
  settings,
  library: [
    { id: "entry_test-port", slug: "test-port", addedAt: 3 },
    { id: "entry_tampered-port", slug: "tampered-port", addedAt: 2 },
    { id: "entry_test-remake", slug: "test-remake", addedAt: 1 },
  ],
  installs: {},
});

after(() => stop());

const tab = (page) => page.getByRole("button", { name: /^Hidden \(\d+\)$/ }).first();
const cards = (page) => page.$$eval("article.library-tile", (els) => els.map((el) => el.dataset.game ?? el.dataset.slug).sort());

for (const [what, settings, shows] of [
  // Test Remake hidden, and an app hidden before it left the library.
  ["an app hidden and then removed", { hidden: ["entry_test-remake", "entry_removed-since"] }, ["test-remake"]],
  // Test Port and Test Remake are one game's two ports: one card for both.
  ["a game's ports on one card", { hidden: ["entry_test-port", "entry_test-remake"], library: { byGame: true } }, ["test-port"]],
]) {
  test(`the Hidden tab's count is the cards it shows: ${what}`, async () => {
    const s = await openApp({ state: state(settings) });
    const { page } = s;
    try {
      await page.locator("article[data-slug='tampered-port']").waitFor();
      await tab(page).click();
      await page.locator("article[data-slug='tampered-port']").waitFor({ state: "detached" });
      assert.deepEqual(await cards(page), shows);
      assert.equal(await tab(page).innerText(), `Hidden (${shows.length})`);
      assert.deepEqual(s.errors, []);
    } finally {
      await s.close();
    }
  });
}

test("the List layout doesn't stack a game's ports, nor count them as one", async () => {
  const hidden = ["entry_test-port", "entry_test-remake"];
  const s = await openApp({ state: state({ hidden, library: { byGame: true, layout: "sidebar" } }), width: 1920 });
  const { page } = s;
  const show = page.locator(".library-sidebar select").first();
  try {
    await page.locator(".sidebar-row[data-slug='tampered-port']").waitFor();
    await show.selectOption({ label: "Hidden (2)" });
    await page.locator(".sidebar-row[data-slug='tampered-port']").waitFor({ state: "detached" });
    assert.deepEqual(await page.$$eval(".sidebar-row[data-slug]", (els) => els.map((el) => el.dataset.slug).sort()), ["test-port", "test-remake"]);
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});

test("with only removed apps' ids hidden there's no Hidden tab", async () => {
  const s = await openApp({ state: state({ hidden: ["entry_removed-since"] }) });
  const { page } = s;
  try {
    await page.locator("article[data-slug='test-remake']").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Hidden/ }).count(), 0);
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});
