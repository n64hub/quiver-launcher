/**
 * An app built for another platform than this computer's: Add puts it in the library, for the player's devices it's
 * for, from its card, its menu, its page and Discover's selection, and nothing downloads or installs here.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { openApp, stop } from "./app.js";

after(stop);

// A Mac, and every app in the catalog Windows' only.
const open = () =>
  openApp({
    state: { library: [], installs: {} },
    config: { os: "macos", arch: "arm64" },
    prepare: (api) => {
      for (const slug of ["test-port", "tampered-port", "test-remake"]) api.setEntry(slug, { supportedOS: ["windows"] });
    },
  });

// Discover shows what this computer runs at first: Windows' apps too, as the player asks for them.
const discover = async (page) => {
  await page.getByRole("button", { name: /^Discover ?\d*$/ }).click();
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("button", { name: /^Platform: / }).click();
  await page.getByRole("menu", { name: "Platform" }).getByRole("menuitemcheckbox", { name: "Windows" }).click();
  await page.keyboard.press("Escape");
  await card(page, "test-port").waitFor();
};
const card = (page, slug) => page.locator(`article[data-slug="${slug}"]`).first();
const saved = (page) =>
  page.evaluate(() => (window.__calls.filter((c) => c.cmd === "write_state" && c.args.name === "library").at(-1)?.args.value ?? []).map((i) => i.slug));
const installs = (page) => page.evaluate(() => window.__calls.filter((c) => /install|download/.test(c.cmd) && c.cmd !== "find_existing_install" && c.cmd !== "installed_mods").length);

test("Add on an app for another platform's card, menu and page puts it in the library, installing nothing", async () => {
  const s = await open();
  const { page } = s;
  try {
    await discover(page);
    // Its card's button: Add, not Install.
    await card(page, "test-port").getByRole("button", { name: "Add", exact: true }).click();
    await page.getByText("Test Port is in your library. Sign in to have it on your other devices.").waitFor();
    await s.until(async () => (await saved(page)).includes("test-port"));
    await card(page, "test-port").getByText("Not available for macOS").waitFor();

    // Its menu's: Add first.
    await card(page, "tampered-port").click({ button: "right" });
    const items = await page.locator('[role="menu"]').getByRole("menuitem").allInnerTexts();
    assert.equal(items[0], "Add", items.join());
    await page.locator('[role="menu"]').getByRole("menuitem", { name: "Add", exact: true }).click();
    await s.until(async () => (await saved(page)).includes("tampered-port"));

    // Its page's: beside why it can't install here, and gone once it's in the library.
    await card(page, "test-remake").locator(".card-open").click();
    const actions = page.locator(".app-actions");
    await actions.getByText("Not available for macOS").waitFor();
    assert.equal(await actions.getByRole("button", { name: "Install", exact: true }).count(), 0);
    await actions.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByText("Test Remake is in your library. Sign in to have it on your other devices.").waitFor();
    await actions.getByRole("button", { name: "Add", exact: true }).waitFor({ state: "detached" });
    await actions.getByText("Not available for macOS").waitFor();
    assert.deepEqual((await saved(page)).sort(), ["tampered-port", "test-port", "test-remake"]);
    assert.equal(await installs(page), 0, "nothing downloaded or installed");
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});

test("Discover's selection adds apps for another platform, and offers no Install for them", async () => {
  const s = await open();
  const { page } = s;
  try {
    await discover(page);
    await card(page, "test-port").click({ modifiers: ["Control"] });
    await card(page, "test-remake").click({ modifiers: ["Control"] });
    const bar = page.locator(".tick-bar");
    await bar.waitFor();
    assert.ok(await bar.getByRole("button", { name: "Install" }).isDisabled(), "nothing to install here");
    await bar.getByRole("button", { name: "Add to library" }).click();
    await page.getByText("2 apps are in your library.").waitFor();
    assert.deepEqual((await saved(page)).sort(), ["test-port", "test-remake"]);
    assert.equal(await installs(page), 0, "nothing downloaded or installed");
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});

test("signed in, Add on an app for another platform says it's for the player's other devices", async () => {
  const s = await open();
  const { page } = s;
  try {
    await page.locator(".account button").click();
    const dialog = page.locator('[role="dialog"]');
    await dialog.locator('form > button[type="button"]').last().click();
    await dialog.locator('input[autocomplete="username"]').fill("elsewhere");
    await dialog.locator('input[autocomplete="new-password"]').fill("a password for the test");
    await dialog.locator("button.primary").click();
    await page.locator(".account-button").waitFor();
    await discover(page);
    await card(page, "test-port").getByRole("button", { name: "Add", exact: true }).click();
    await page.getByText("Test Port is in your library, for your other devices.").waitFor();
    assert.equal(await installs(page), 0, "nothing downloaded or installed");
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});
