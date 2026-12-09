// Machine review panels (SPEC §8; §9; §20) against the static build, with /api/review answered here.
import { expect, test, type Page, type Route } from "@playwright/test";
import { birthdayParty, mockWrites, patch, signIn } from "./helpers";

const done = (over: Record<string, unknown> = {}) => ({
  state: "done",
  model: "gpt-test",
  revs: { "1": 1 },
  text: "No problems found.",
  reason: null,
  startedAt: "2026-11-29T10:00:00.000Z",
  finishedAt: "2026-11-29T10:00:05.000Z",
  ...over,
});
/** Answer GET /api/review with `read` (a status and body, or a function of the request's number). */
async function serveRead(
  page: Page,
  read: { status?: number; json: unknown } | ((number: string | null) => { status?: number; json: unknown }),
) {
  await page.route("**/api/review?**", (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const number = new URL(route.request().url()).searchParams.get("number");
    const answer = typeof read === "function" ? read(number) : read;
    return route.fulfill({ status: answer.status ?? 200, json: answer.json });
  });
}
/** Hold POST /api/review until `release` answers it. */
async function holdRun(page: Page) {
  let release!: (answer: { status?: number; json: unknown }) => void;
  const answered = new Promise<{ status?: number; json: unknown }>((r) => (release = r));
  const sent: unknown[] = [];
  await page.route("**/api/review", async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    const a = await answered;
    await route.fulfill({ status: a.status ?? 201, json: a.json });
  });
  return { sent, release };
}
const panel = (page: Page) => page.locator("section.machine-review");

test("shows nothing while review is off, and nothing on Proposals at all", async ({ page }) => {
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await serveRead(page, { json: { enabled: false, runnable: false, review: null, stale: false } });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { name: "Discussion" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Machine review" })).toHaveCount(0);
  await page.unroute("**/api/review?**");
  await serveRead(page, { json: { enabled: true, runnable: true, review: done(), stale: false } });
  await page.goto("/#/birthday-party");
  await page.reload();
  await expect(page.locator(".row").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Machine review" })).toHaveCount(0);
});

test("says new reviews are paused, with no button, while the service is not ready", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await serveRead(page, { json: { enabled: true, runnable: false, review: done(), stale: false } });
  await page.goto("/#/birthday-party/p/1");
  await expect(panel(page).getByText("No problems found.")).toBeVisible();
  await expect(panel(page).getByText("New reviews are paused for now. An admin can say why.")).toBeVisible();
  await expect(panel(page).getByRole("button")).toHaveCount(0);
});

test("a member runs a review: the button says so while it runs, other actions stay open, and the result is labelled", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await mockWrites(page);
  await serveRead(page, { json: { enabled: true, runnable: true, review: null, stale: false } });
  const run = await holdRun(page);
  await page.goto("/#/birthday-party/p/1");
  await panel(page).getByRole("button", { name: "Review wording" }).click();
  await expect(panel(page).getByRole("button", { name: "Reviewing…" })).toBeDisabled();
  expect(run.sent).toEqual([{ set: "birthday-party", number: 1, expectedRev: 1 }]);
  await page.getByLabel("Add a comment").fill("Still typing while it runs.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeEnabled();
  // A snapshot refresh moving the proposal to revision 2 while the review is in flight keeps the panel mounted and marks the rev-1 result stale.
  await patch(page, (json) => {
    json.revision += 1;
    birthdayParty(json).proposals.find((p: { number: number }) => p.number === 1).revision = 2;
  });
  const refreshed = page.waitForResponse("**/data/snapshot.json");
  await page.getByRole("button", { name: "Post comment" }).click();
  await refreshed;
  await expect(panel(page).getByRole("button", { name: "Reviewing…" })).toBeDisabled();
  run.release({ json: { ok: true, review: done({ text: "1. **Line 4** cites a section that does not exist." }) } });
  await expect(panel(page).getByRole("button", { name: "Review again" })).toBeEnabled();
  await expect(
    panel(page).getByText("Machine-generated suggestions from gpt-test, for revision 1. They advise only; nothing has been changed."),
  ).toBeVisible();
  await expect(panel(page).getByText("The wording has changed since this review.")).toBeVisible();
  await expect(panel(page).locator("strong")).toHaveText("Line 4");
});

test("an alternate reads a review and has no button", async ({ page }) => {
  await signIn(page, { name: "Alex Alternate", roles: { "birthday-party": "alternate" } });
  await serveRead(page, { json: { enabled: true, runnable: true, review: done(), stale: false } });
  await page.goto("/#/birthday-party/p/1");
  await expect(panel(page).getByText("No problems found.")).toBeVisible();
  await expect(panel(page).getByRole("button")).toHaveCount(0);
});

test("a withdrawn proposal has no panel", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).proposals.find((p: { number: number }) => p.number === 1).state = "withdrawn";
  });
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await serveRead(page, { json: { enabled: true, runnable: true, review: done(), stale: false } });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { name: "Discussion" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Machine review" })).toHaveCount(0);
});

test("an untrusted reply renders as text: no script, no image, no unsafe link", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  const reply =
    "# A heading\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) and [ok](https://example.org)";
  await serveRead(page, { json: { enabled: true, runnable: true, review: done({ text: reply }), stale: false } });
  let dialogs = 0;
  page.on("dialog", (d) => (dialogs++, void d.dismiss()));
  await page.goto("/#/birthday-party/p/1");
  await expect(panel(page).getByText("<script>alert(1)</script>")).toBeVisible();
  await expect(panel(page).locator("script, img")).toHaveCount(0);
  await expect(panel(page).locator("h3")).toHaveText("A heading"); // under the panel's h2, never a second h1
  await expect(panel(page).locator("h1, h2:not(#machine-review-1)")).toHaveCount(0);
  for (const href of await panel(page)
    .locator("a")
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))
    expect(href).not.toMatch(/^javascript:/i);
  expect(dialogs).toBe(0);
});

test("a stale review says the wording changed; a failed one says why and offers to run again", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await serveRead(page, (number) => ({
    json:
      number === "1"
        ? { enabled: true, runnable: true, review: done(), stale: true }
        : {
            enabled: true,
            runnable: true,
            review: done({ state: "failed", text: null, reason: "timeout", revs: { "2": 1 } }),
            stale: false,
          },
  }));
  await page.goto("/#/birthday-party/p/1");
  await expect(panel(page).getByText("The wording has changed since this review.")).toBeVisible();
  await page.goto("/#/birthday-party/p/1a");
  await expect(panel(page).getByRole("status")).toHaveText("The review service did not answer in time.");
  await expect(panel(page).getByRole("button", { name: "Review again" })).toBeEnabled();
});

for (const [error, words, extra] of [
  ["review-running", "A review is already running.", {}],
  ["review-instance-limit", "This site’s hourly review limit is reached.", {}],
  ["review-person-limit", "You have reached your hourly review limit.", {}],
  ["review-too-large", "Too much text to review at once (212,345 of 200,000 characters).", { chars: 212345, max: 200000 }],
  ["stale", "The wording changed; reload and try again.", {}],
  ["review-unconfirmed", "Reviews are paused until an admin confirms the review service.", {}],
] as const) {
  test(`a refused review (${error}) says so in plain words`, async ({ page }) => {
    await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
    await serveRead(page, { json: { enabled: true, runnable: true, review: null, stale: false } });
    const run = await holdRun(page);
    await page.goto("/#/birthday-party/p/1");
    await panel(page).getByRole("button", { name: "Review wording" }).click();
    const status = error === "review-too-large" ? 413 : error.endsWith("-limit") ? 429 : 409;
    run.release({ status, json: { error, ...extra } });
    await expect(panel(page).getByRole("alert")).toHaveText(words);
    await expect(panel(page).getByRole("button", { name: "Review wording" })).toBeEnabled();
  });
}

test("someone the Worker refuses (403) sees no panel", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await serveRead(page, { status: 403, json: { error: "forbidden" } });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { name: "Discussion" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Machine review" })).toHaveCount(0);
});

test("no horizontal scroll at 360 and 390 px with a long review", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  const long = `${"A long unbroken word ".repeat(40)}\n\n- ${"https://example.org/".repeat(8)}\n\n\`\`\`\n${"x".repeat(400)}\n\`\`\``;
  await serveRead(page, { json: { enabled: true, runnable: true, review: done({ text: long }), stale: true } });
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/#/birthday-party/p/1");
    await expect(panel(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test("leaves the machine review out of print", async ({ page }) => {
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await serveRead(page, { json: { enabled: true, runnable: true, review: done(), stale: false } });
  await page.goto("/#/birthday-party/p/1");
  await expect(panel(page)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(panel(page)).toBeHidden();
});
