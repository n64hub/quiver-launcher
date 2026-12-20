/**
 * Changing Browse's sort or filters while its Show more is near the screen: the next page is asked for with the list's
 * own cursor, never the last list's with the new order (which the site refuses), and the new order's first page shows.
 */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

let s, page;

before(async () => {
  s = await openApp({ prepare: (api) => api.addApps(150, (i) => ({ consoles: [i % 2 ? "n64" : "snes"] })) });
  ({ page } = s);
});

beforeEach(async () => {
  await page.reload();
  await page.getByRole("button", { name: "Discover" }).first().click();
  await page.locator(".discover .shelf-row article").first().waitFor();
  await page.locator(".more button").waitFor();
});

after(async () => {
  await s?.close();
  await stop();
});

const lists = () => s.api.catalogQueries().filter((q) => q.path === "catalog:list");
/** The site's catalog:list asks since `from`, as [sort, cursor]. */
const asked = (from) => lists().slice(from).map((q) => [q.args.sort ?? null, q.args.paginationOpts.cursor]);

/** Show more `screens` of the page's height under what shows. */
const showMoreBelow = (screens) =>
  page.evaluate((screens) => {
    const area = document.querySelector(".shell > main");
    const below = () => document.querySelector(".more").getBoundingClientRect().top - area.getBoundingClientRect().bottom;
    area.scrollTop += below() - screens * area.clientHeight;
  }, screens);

/** The sort picked as a player does, without scrolling the page to it. */
const sortBy = (value) =>
  page.evaluate((value) => {
    const select = document.querySelector('select[aria-label="Sort"]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);

/**
 * The new order's asks since `from` go through its own pages in turn (the site's cursor here is how many apps came
 * before): no next page with the last order's cursor, which the site refuses, and the new order's first page shows.
 */
async function newOrderAsked(from, sort) {
  await s.until(async () => (await page.locator("article[data-slug]").count()) && !(await page.locator(".more .spinner").count()));
  await page.waitForTimeout(500);
  const sent = asked(from).filter(([to]) => to === sort).map(([, cursor]) => cursor);
  assert.deepEqual(sent, [null, "24", "48", "72"].slice(0, sent.length), `the new order's pages in turn, each after its own: ${JSON.stringify(asked(from))}`);
  assert.ok(sent.length, "its first page was asked for");
  assert.equal(await page.getByText("Couldn't reach quiverlauncher.com").count(), 0);
}

test("a sort picked with Show more in view asks for the new order's first page, not the last order's next", async () => {
  const from = lists().length;
  // Show more on the screen, its next page in.
  await showMoreBelow(-0.2);
  await page.locator(".more button").waitFor();
  await page.waitForTimeout(800);
  await sortBy("rating");
  await newOrderAsked(from, "rating");
});

test("a sort picked while the next page is on its way doesn't ask for the last order's next one either", async () => {
  // The next page's answer held till the sort has changed.
  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  await page.route(/\/api\/v1\/apps\?.*cursor=/, async (route) => {
    await Promise.race([answered, new Promise((r) => setTimeout(r, 5000))]);
    await route.continue();
  });
  try {
    const from = lists().length;
    await showMoreBelow(1);
    await page.locator(".more .spinner").waitFor();
    await sortBy("name");
    answer();
    await newOrderAsked(from, "name");
  } finally {
    answer();
    await page.unrouteAll({ behavior: "wait" });
  }
});
