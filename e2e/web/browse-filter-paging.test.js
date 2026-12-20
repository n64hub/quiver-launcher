/**
 * Changing a filter while Browse's Show more is still asking for the last list's pages (issue 766): the next page's
 * cursor belongs to the list it came with, and the site refuses it with other filters (400), so it mustn't go out with
 * the new ones, and the new list shows rather than "Couldn't reach quiverlauncher.com".
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

let s, page;

before(async () => {
  // Several pages of apps, on two consoles.
  s = await openApp({ prepare: (api) => api.addApps(300, (i) => ({ consoles: [i % 2 ? "n64" : "snes"] })) });
  ({ page } = s);
});

after(async () => {
  await s?.close();
  await stop();
});

test("a filter picked while the next page is on its way asks for the new list, not the old list's next page", async () => {
  // As the site does: a cursor is only good with the filters of the list it came with. Each answer is slow, so the
  // filter is picked while Show more is still going.
  const lists = new Map();
  const mismatched = [];
  const asked = [];
  const filterOf = (url) => {
    const p = new URL(url).searchParams;
    return JSON.stringify(["console", "consoles", "maker", "makers", "search", "sort", "projectTypes", "platforms", "ai", "setup"].map((n) => p.getAll(n)));
  };
  await page.route(/\/api\/v1\/apps\?/, async (route) => {
    const url = route.request().url();
    const cursor = new URL(url).searchParams.get("cursor");
    await new Promise((r) => setTimeout(r, 250));
    if (cursor && !lists.get(cursor)?.has(filterOf(url))) {
      mismatched.push(url);
      return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_PARAMETERS", message: "Invalid cursor, filter or release ID" } }) });
    }
    const response = await route.fetch();
    const body = await response.json();
    // The mock's cursors are places in the list, so two lists can have the same one.
    if (body.nextCursor) lists.set(body.nextCursor, (lists.get(body.nextCursor) ?? new Set()).add(filterOf(url)));
    asked.push(url);
    await route.fulfill({ response, json: body });
  });
  // When an observer says what's near the screen is the browser's to choose: here, when the test says so, so the
  // System filter can be ticked between Browse drawing its new filters and drawing its spinner in Show more's place.
  await page.addInitScript(() => {
    const live = new Set();
    window.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.targets = new Set();
      }
      observe(target) {
        this.targets.add(target);
        live.add(this);
      }
      unobserve(target) {
        this.targets.delete(target);
      }
      disconnect() {
        live.delete(this);
      }
      takeRecords() {
        return [];
      }
    };
    window.__near = () => {
      for (const watch of [...live]) {
        const entries = [...watch.targets].filter((t) => t.isConnected).map((target) => ({ target, isIntersecting: true, intersectionRatio: 1 }));
        if (entries.length) watch.callback(entries, watch);
      }
    };
  });
  await page.reload();
  await page.getByRole("button", { name: "Discover" }).first().click();
  await page.locator(".more button").waitFor();
  // Scrolled a little, as Show more under a list's first page asks for nothing till the player has.
  await page.evaluate(
    () =>
      new Promise((scrolled) => {
        const area = document.querySelector(".shell > main");
        area.addEventListener("scroll", scrolled, { once: true });
        area.scrollBy(0, 40);
      }),
  );
  await page.locator(".browse-bar .search-filters").click();
  await page.locator(".filter-bar .pill-button", { hasText: "Any system" }).click();
  await page.locator(".pill-menu [role=menuitemcheckbox]", { hasText: "64" }).waitFor();
  // Show more is near the screen just as the system is ticked: the list under it is still the last filters'.
  await page.evaluate(async () => {
    [...document.querySelectorAll(".pill-menu [role=menuitemcheckbox]")].find((b) => b.textContent.includes("64")).click();
    // Browse draws the new filters (React does it as the click's microtask), its spinner not yet.
    await Promise.resolve();
    window.__near();
  });
  // The new list's first page, and whatever pages Show more asks for after it.
  await page.waitForTimeout(3000);
  assert.deepEqual(mismatched, [], "no page asked for with another list's cursor");
  assert.equal(await page.getByText("Couldn't reach quiverlauncher.com").count(), 0, "no message that the site can't be reached");
  assert.ok(asked.some((url) => /console=n64/.test(url) && !/cursor=/.test(url)), "the new list asked for");
  const slugs = await page.locator("main article[data-slug]").evaluateAll((cards) => cards.map((c) => c.dataset.slug).filter((slug) => slug.startsWith("app-")));
  assert.ok(slugs.length, "its apps show");
  assert.ok(slugs.every((slug) => Number(slug.slice(4)) % 2 === 0), `only the N64's: ${slugs.filter((slug) => Number(slug.slice(4)) % 2)}`);
});
