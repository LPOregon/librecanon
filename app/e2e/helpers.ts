// Shared e2e helpers: GitHub API mock + join flow. Selectors stay
// role/text-based so these specs survive a framework change.
import { expect, type Page } from "@playwright/test";

/** Canned GitHub API: repo perms and the write path (refs/contents/pulls). */
export async function mockApi(page: Page) {
  await page.route("https://api.github.com/**", async (route) => {
    const req = route.request();
    const url = req.url();
    const method = req.method();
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
  await page.getByLabel("Personal access token", { exact: true }).fill("ghp_e2e_token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  // Success navigates to the set; the stored session shows on the Join page.
  await expect(page.getByRole("heading", { name: "Libertarian Party of Oregon", exact: true })).toBeVisible();
  await page.goto("/#/lpo/join");
  await expect(page.getByText("Joined as E2E Member")).toBeVisible();
  await expect(page.getByRole("button", { name: "Leave" })).toBeVisible();
}

/** Rewrite the snapshot in flight; `fn` receives the whole parsed snapshot. */
export async function patch(page: Page, fn: (json: any) => void) {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    fn(json);
    await route.fulfill({ response: res, json });
  });
}
export const lpo = (json: any) => json.sets.find((s: { id: string }) => s.id === "lpo");
export const proposal = (json: any, id: string) => lpo(json).proposals.find((p: { id: string }) => p.id === id);

/** Seed an existing personal-token session for tests of editor presentation. */
export async function existingSession(page: Page, set = "lpo") {
  await page.goto("/#/");
  await page.evaluate((id) => localStorage.setItem(`librecanon/access/${id}`, JSON.stringify({ mode: "personal-token", name: "Member", token: "test" })), set);
}
