// Takes the marketing page's pictures (site/index.html) from the lived-in instance, signed in, in both colour schemes: `npm run site:shots`.
// Nothing is recorded: each stops before the button that would write. In a meeting, "Next" does send which item is before the committee
// (POST /api/meeting), which is not part of the record. A control it cannot find fails the run, and with it the publish (pages.yml).
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { ISSUER } from "./constants.mjs";

// Phone width: the page shows three across, near their own size, so the words stay readable. Tall enough for the whole meeting bar, which takes at most half the screen.
// The one wide picture sets its own screen, below.
test.use({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });

for (const scheme of ["light", "dark"] as const)
  test.describe(scheme, () => {
    test.use({ colorScheme: scheme });

    const open = async (page: Page, email: string, screen: string) => {
      const token = (await (await page.request.get(`${ISSUER}/token?email=${encodeURIComponent(email)}`)).text()).trim();
      await page.context().setExtraHTTPHeaders({ "cf-access-jwt-assertion": token });
      await page.clock.setFixedTime(new Date("2026-12-09T20:00:00-08:00")); // the fixture's own "today"
      await page.goto(`/#/birthday-party/${screen}`);
    };
    const shoot = async (page: Page, name: string) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: fileURLToPath(new URL(`../../site/shots/${name}-${scheme}.png`, import.meta.url)) });
    };

    test("suggesting wording in place", async ({ page }) => {
      await open(page, "theo@sim.example", "text");
      const note = page.locator('.margin-card[data-proposal-id="A"]').first();
      await note.getByRole("button").first().click();
      await note.getByRole("button", { name: "Suggest wording" }).click();
      const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
      await field.fill((await field.inputValue()).replace("four thousand", "three thousand"));
      const change = page.getByRole("region", { name: "Your change" });
      await expect(change.locator("ins")).toBeVisible(); // the fixture's wording moved on: pick another word to change
      await change.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shoot(page, "suggest");
    });

    test("a decision in a meeting", async ({ page }) => {
      await open(page, "peg@sim.example", "text");
      await page.getByRole("button", { name: "Start meeting", exact: true }).click();
      await page.getByRole("button", { name: /^Next: #/ }).click();
      await page.getByRole("button", { name: "Recommended", exact: true }).click();
      await page.getByLabel("Yes", { exact: true }).fill("5");
      await page.getByLabel("No", { exact: true }).fill("1");
      await page.getByLabel("Abstain", { exact: true }).fill("0");
      await expect(page.getByRole("button", { name: "Record count" })).toBeVisible();
      await shoot(page, "meeting");
    });

    test("ranking the package", async ({ page }) => {
      await open(page, "hal@sim.example", "proposals");
      await page.getByRole("button", { name: "Committee ranking" }).click();
      await page.getByRole("heading", { name: "My ranking" }).evaluate((el) => el.scrollIntoView());
      await shoot(page, "ranking");
    });

    test.describe("at a desk", () => {
      test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

      test("a meeting at a desk", async ({ page }) => {
        await open(page, "peg@sim.example", "text");
        await page.getByRole("button", { name: "Start meeting", exact: true }).click();
        await page.getByRole("button", { name: /^Next: #/ }).click();
        // The paragraph of the item in the bar: all three things the picture's words promise, or no picture.
        const now = page.locator(".text-row.is-now");
        await expect(now.locator(".text-cell").locator("ins, del").first()).toBeInViewport();
        await expect(now.locator(".margin-card").first()).toBeInViewport();
        await expect(page.getByRole("region", { name: "Meeting", exact: true })).toBeInViewport();
        await page.mouse.move(0, 0); // off "Next", which would be pictured shaded
        await shoot(page, "meeting-wide");
      });
    });
  });
