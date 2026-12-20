/**
 * Library's local Player reports (verdicts) and Download format (formats)
 * filters and Smart Playlists: filters cached entries in memory with zero
 * network calls and saves cleanly into playlists.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

after(() => stop());

const state = {
  library: [
    { id: "entry_test-port", slug: "test-port", addedAt: 3 },
    { id: "entry_tampered-port", slug: "tampered-port", addedAt: 2 },
    { id: "entry_test-remake", slug: "test-remake", addedAt: 1 },
  ],
  collections: [],
};

test("Library filters locally by Download format and Player reports and saves into a Smart Playlist", async () => {
  const s = await openApp({ state });
  const { page } = s;
  try {
    await page.locator("article[data-slug='test-port']").waitFor();
    await page.locator("article[data-slug='tampered-port']").waitFor();
    await page.locator("article[data-slug='test-remake']").waitFor();

    const requestsBefore = s.api.apiRequests().length;
    const shownSlugs = () =>
      page.locator("article[data-slug]").evaluateAll((all) => all.map((a) => a.dataset.slug));

    // Open Library filters and pick Download format: Flatpak -> only Tampered Port.
    await page.getByRole("button", { name: "Filters", exact: true }).click();
    await page.getByRole("button", { name: /^Download format/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "Flatpak" }).click();
    await page.keyboard.press("Escape");

    await s.until(async () => {
      const slugs = await shownSlugs();
      return slugs.length === 1 && slugs[0] === "tampered-port";
    });

    // Save current filter directly as a Smart Playlist ("Flatpak games") — opens the new playlist tab automatically.
    await page.getByRole("button", { name: "Save as playlist" }).click();
    const dialog = page.getByRole("dialog", { name: "New playlist" });
    await dialog.getByRole("textbox", { name: "Playlist name" }).fill("Flatpak games");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });

    // The Smart Playlist tab shows only Tampered Port even after the filter bar resets.
    await page.getByRole("button", { name: /^Flatpak games/ }).first().waitFor();
    await s.until(async () => {
      const slugs = await shownSlugs();
      return slugs.length === 1 && slugs[0] === "tampered-port";
    });

    // Back to All -> clear any active filters -> test Player reports: Doesn't run -> only Test Remake.
    const showSelect = page.locator('select[aria-label="Show"]');
    if (await showSelect.count()) {
      await showSelect.selectOption("all");
    } else {
      await page.locator('[data-tab="all"] button, button[title="All"]').first().click();
    }
    const clearAll = page.getByRole("button", { name: "Clear all" });
    if (await clearAll.count()) await clearAll.click();
    await s.until(async () => (await shownSlugs()).length === 3);

    const reportsBtn = page.getByRole("button", { name: /^Player reports/ });
    if (!(await reportsBtn.count())) await page.getByRole("button", { name: "Filters", exact: true }).click();
    await reportsBtn.click();
    await page.getByRole("menuitemcheckbox", { name: "Doesn't run" }).click();
    await page.keyboard.press("Escape");

    await s.until(async () => {
      const slugs = await shownSlugs();
      return slugs.length === 1 && slugs[0] === "test-remake";
    });

    // Zero filter or /releases requests were made while filtering the library locally
    // (background Browse shelf prefetches are unrelated).
    const filterOrReleaseRequests = s.api
      .apiRequests()
      .slice(requestsBefore)
      .filter((r) => /[?&](format|formats|verdict|verdicts)=|\/releases(\?|$)/.test(r));
    assert.deepEqual(filterOrReleaseRequests, []);
  } finally {
    await s.close();
  }
});
