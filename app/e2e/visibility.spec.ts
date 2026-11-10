import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./helpers";

const CF = "https://api.cloudflare.com/client/v4/accounts/acct123/access/apps";

/** Admin › Visibility drives the Cloudflare Access app (API mocked). */
async function mockCf(page: Page, existing: boolean) {
  await mockApi(page);
  await page.route("https://api.cloudflare.com/**", async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    if (method === "GET" && url.includes("/access/apps")) {
      return route.fulfill({
        json: existing
          ? { success: true, errors: [], result: [{ id: "app-1", name: "B", domain: "lpo.example.pages.dev", type: "self_hosted", policies: [{ name: "C", decision: "allow", include: [{ email: { email: "old@example.org" } }] }] }] }
          : { success: true, errors: [], result: [] },
      });
    }
    if ((method === "POST" || method === "PUT") && url.includes("/access/apps")) {
      return route.fulfill({ json: { success: true, errors: [], result: {} } });
    }
    return route.fulfill({ json: {} });
  });
}

test("apply creates the Access app", async ({ page }) => {
  await mockCf(page, false);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Cloudflare account ID").fill("acct123");
  await page.getByLabel(/API token/).fill("cf-token");
  await page.getByLabel("Site hostname").fill("lpo.example.pages.dev");
  await page.getByLabel("Member emails (one per line)").fill("a@example.org\nb@example.org");
  await page.getByRole("button", { name: "Apply Access policy" }).click();
  await expect(page.getByText(/Access app created for lpo\.example\.pages\.dev \(2 members\)/)).toBeVisible();
});

test("load members fills the list, apply updates", async ({ page }) => {
  await mockCf(page, true);
  await page.goto("/#/lpo/admin");
  await page.getByLabel("Cloudflare account ID").fill("acct123");
  await page.getByLabel(/API token/).fill("cf-token");
  await page.getByLabel("Site hostname").fill("lpo.example.pages.dev");
  await page.getByRole("button", { name: "Load members" }).click();
  await expect(page.getByLabel("Member emails (one per line)")).toHaveValue("old@example.org");
  await page.getByRole("button", { name: "Apply Access policy" }).click();
  await expect(page.getByText(/Access policy updated/)).toBeVisible();
});
