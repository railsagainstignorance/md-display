import { expect, test } from "@playwright/test";

const navWidth = (page: import("@playwright/test").Page) =>
  page.locator("#mdd-nav").evaluate((el) => el.getBoundingClientRect().width);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#mdd-rendered h1").first()).toBeVisible();
});

test("the top-left button cycles the nav full, narrow, closed and back", async ({ page }) => {
  const toggle = page.locator("#mdd-nav-toggle");
  const nav = page.locator("#mdd-nav");
  expect(await navWidth(page)).toBe(270);
  await expect(toggle).toHaveAccessibleName("Narrow the nav");

  await toggle.click();
  expect(await navWidth(page)).toBe(90);
  await expect(page.locator('#mdd-nav-links a[data-id="tables"]')).toBeVisible();
  await expect(toggle).toHaveAccessibleName("Hide the nav");

  await toggle.click();
  await expect(nav).toBeHidden();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // The doc takes the whole width, clear of the button.
  const heading = await page.locator("#mdd-rendered h1").first().boundingBox();
  const button = (await toggle.boundingBox())!;
  expect(heading!.x).toBeLessThan(100);
  expect(heading!.y).toBeGreaterThan(button.y + button.height);

  await toggle.click();
  expect(await navWidth(page)).toBe(270);
});

// Guards against the full labels being cut short in the narrow nav, where
// "Open file…" and "Open folder…" both read "Open…".
test("the narrow nav's buttons show short labels, uncut", async ({ page }) => {
  const toolbar = page.locator("#mdd-toolbar");
  await page.locator("#mdd-nav-toggle").click();
  for (const name of ["📄 file", "📁 folder", "📝 raw md", "📋 copy", "🖨️ save pdf", "⬇️ downld"]) {
    const b = toolbar.getByRole("button", { name, exact: true });
    await expect(b).toBeVisible();
    expect(await b.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await page.locator("#mdd-nav-toggle").click();
  await page.locator("#mdd-nav-toggle").click();
  await expect(toolbar.getByRole("button", { name: "📄 Open file…", exact: true })).toBeVisible();
});

test("the nav's width is remembered across reloads", async ({ page }) => {
  await page.locator("#mdd-nav-toggle").click();
  await page.reload();
  await expect(page.locator("#mdd-rendered h1").first()).toBeVisible();
  expect(await navWidth(page)).toBe(90);
});

// Guards against a first visit on a phone giving the full-width nav most of
// the screen.
test("a first visit on a narrow window starts with the nav narrow", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 375, height: 700 } });
  await page.goto("/");
  await expect(page.locator("#mdd-rendered h1").first()).toBeVisible();
  expect(await navWidth(page)).toBe(90);
  await page.close();
});

test("on a narrow window the nav stays beside the doc", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  const nav = (await page.locator("#mdd-nav").boundingBox())!;
  const content = (await page.locator("#mdd-content").boundingBox())!;
  expect(nav.x).toBe(0);
  expect(content.x).toBe(nav.width);
  expect(content.y).toBe(0);
});
