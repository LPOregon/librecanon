// Shared e2e helpers: GitHub API mock + join flow. Selectors stay
// role/text-based so these specs survive the Svelte port (plan step 3).
import { expect, type Page } from "@playwright/test";

// Golden vector from core/access.test.ts: decrypts to "ghp_test" with the
// passphrase below. Served as the published access file.
export const GOLDEN = {
  v: 1,
  kdf: "PBKDF2-SHA256",
  iter: 600000,
  salt: "AAECAwQFBgcICQoLDA0ODw==",
  iv: "AAECAwQFBgcICQoL",
  ct: "LbttTa0Iavu34A7NsAAUuz7hiT+BhnZ3",
  cycle: "2027",
  expires: "2027-04-30",
};
export const PASSPHRASE = "correct horse battery staple extra";

/** Canned GitHub API: access file, repo perms, and the write path (refs/contents/pulls). */
export async function mockApi(page: Page) {
  await page.route("https://api.github.com/**", async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
    if (url.endsWith("/contents/access/lpo.json")) {
      return route.fulfill({ json: { content: Buffer.from(JSON.stringify(GOLDEN)).toString("base64") } });
    }
    if (method === "GET" && /\/repos\/[^/]+\/[^/]+$/.test(url)) {
      return route.fulfill({ json: { permissions: { push: true } } });
    }
    if (method === "GET" && url.includes("/git/refs/heads/")) {
      return route.fulfill({ json: { object: { sha: "abc123" } } });
    }
    if (method === "GET" && url.includes("/contents/")) {
      return route.fulfill({ json: { sha: "def456" } });
    }
    if (method === "POST" && url.endsWith("/git/refs")) {
      return route.fulfill({ status: 201, json: {} });
    }
    if (method === "PUT" && url.includes("/contents/")) {
      return route.fulfill({ json: { content: { sha: "ghi789" } } });
    }
    if (method === "POST" && url.endsWith("/pulls")) {
      return route.fulfill({ status: 201, json: { number: 99 } });
    }
    return route.fulfill({ json: {} });
  });
}

/** Join the committee through the UI (API mocked). */
export async function join(page: Page) {
  await page.goto("/#/lpo/join");
  await page.getByLabel("Your name", { exact: true }).fill("E2E Member");
  await page.getByLabel("Committee passphrase", { exact: true }).fill(PASSPHRASE);
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  // Success navigates to the set; the stored session shows on the Join page.
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
  await page.goto("/#/lpo/join");
  await expect(page.getByText("Joined as E2E Member")).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave" })).toBeVisible();
}
