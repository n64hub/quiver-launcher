/**
 * Searching Browse's catalog: a word typed quickly is one search, not one per key, and its results come 24 at a time
 * (a page as the site's catalog has), with Show more bringing the next 24: once the player scrolls, not by itself
 * as the first page is drawn.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

let s, page;

before(async () => {
  // More apps named alike than two pages of a search hold.
  s = await openApp({ prepare: (api) => api.addApps(60) });
  ({ page } = s);
});

after(async () => {
  await s?.close();
  await stop();
});

/** The catalog searches asked for so far, each as its query. */
const searches = () =>
  s.api
    .apiRequests()
    .map((r) => new URL(r, "http://x"))
    .filter((u) => u.pathname === "/api/v1/apps" && u.searchParams.has("search"))
    .map((u) => u.searchParams);

test("typing a word asks for one search, 24 apps a page, its next page once the player scrolls, and Show more each next page once", async () => {
  await page.getByRole("button", { name: "Discover" }).first().click();
  const before = searches().length;
  // A key every 40 ms, as quick typing goes: the search waits till the typing stops. Typed in the page, on its own
  // timers: sent a key at a time from here, a busy runner left more than the search's wait between two of them, and
  // the app rightly searched for "a" first.
  await page.getByRole("textbox", { name: "Search the catalog" }).evaluate(async (box, text) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    box.focus();
    for (const key of text) {
      set.call(box, box.value + key);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
    }
  }, "app");
  const cards = page.locator("article[data-slug]");
  const more = page.getByRole("button", { name: "Show more" });
  // Not the second page by itself, though Show more is near the screen under the first: only once the player scrolls.
  // Read once the search's first page is drawn (only apps named so: till it answers, the grid is the whole catalog's).
  await s.until(async () => (await more.count()) && (await cards.evaluateAll((all) => all.length && all.every((a) => a.dataset.slug.startsWith("app-")))));
  await page.waitForTimeout(500);
  assert.equal(await cards.count(), 24, "only the first page, till the player scrolls");
  assert.equal(searches().length - before, 1, "one search, no second page yet");
  await page.evaluate(() => document.querySelector(".shell > main").scrollBy(0, 40));
  await s.until(async () => (await cards.count()) === 48 && !(await page.locator(".more .spinner").count()));
  // Pressed where it is: a click scrolls it into view first, which brings it near the screen, so it pressed itself and
  // was gone (its page asked for) before the click came.
  await more.dispatchEvent("click");
  await s.until(async () => (await cards.count()) >= 60 && !(await more.count()) && !(await page.locator(".more .spinner").count()));
  const asked = searches().slice(before);
  assert.ok(asked.every((p) => p.get("search") === "app" && p.get("limit") === "24"), "24 apps a page, for the whole word");
  // One search for the word, not one a key, and each next page once: a Show more still on the screen as its page is
  // drawn asked for it a second time.
  assert.deepEqual(
    asked.map((p) => p.get("cursor")),
    [null, "24", "48"],
  );
});

test("an app that comes again on the next page, as one moved in the order between them can, shows once", async () => {
  await page.reload();
  await page.getByRole("button", { name: "Discover" }).first().click();
  // The second page also has the first page's first app, as a first page some minutes older than it can.
  let again;
  await page.route(/\/api\/v1\/apps\?.*search=app.*cursor=24/, async (route) => {
    const first = new URL(route.request().url());
    first.searchParams.delete("cursor");
    again = (await (await route.fetch({ url: String(first) })).json()).items[0];
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, items: [again, ...body.items] } });
  });
  try {
    const asked = searches().length;
    await page.getByRole("textbox", { name: "Search the catalog" }).fill("app");
    const cards = page.locator("article[data-slug]");
    // Scrolled once the search's first page is in, for its second (a click on Show more scrolls it to the screen too,
    // which asks for the page first, and the button is gone by the time it's clicked).
    await s.until(async () => searches().length > asked && (await cards.count()) === 24 && (await page.locator(".more button").count()));
    await page.evaluate(() => document.querySelector(".shell > main").scrollBy(0, 40));
    await s.until(() => again);
    await s.until(async () => (await cards.count()) > 24);
    await page.waitForTimeout(300);
    const slugs = await cards.evaluateAll((all) => all.map((a) => a.dataset.slug));
    assert.ok(slugs.includes(again.slug));
    assert.equal(new Set(slugs).size, slugs.length, "each app once");
  } finally {
    await page.unrouteAll({ behavior: "wait" });
  }
});
