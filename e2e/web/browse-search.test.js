/**
 * Searching Browse's catalog: a word typed quickly is one search, not one per key, and its results come 24 at a time
 * (a page as the site's catalog has), with Show more bringing the next 24.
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

test("typing a word asks for one search of 24 apps, and Show more the next 24", async () => {
  await page.getByRole("button", { name: "Discover" }).first().click();
  const before = searches().length;
  // A key every 40 ms, as quick typing goes: the search waits till the typing stops.
  await page.getByRole("textbox", { name: "Search the catalog" }).pressSequentially("app", { delay: 40 });
  await s.until(() => searches().length > before);
  await s.until(async () => (await page.locator("article[data-slug]").count()) === 24);
  const first = searches().slice(before);
  assert.deepEqual(
    first.map((p) => [p.get("search"), p.get("limit"), p.get("cursor")]),
    [["app", "24", null]],
    "one search, for the whole word",
  );

  await page.getByRole("button", { name: "Show more" }).click();
  await s.until(async () => (await page.locator("article[data-slug]").count()) === 48);
  const next = searches().slice(before + 1);
  assert.equal(next.length, 1);
  assert.equal(next[0].get("search"), "app");
  assert.equal(next[0].get("limit"), "24");
  assert.ok(next[0].get("cursor"), "the page after the first");
});
