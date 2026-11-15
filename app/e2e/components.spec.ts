import { expect, test } from "@playwright/test";

test("a stale tab shows the reload message when focus returns", async ({ page }) => {
  await page.route("**/data/version.json", (route) => route.fulfill({ json: { engine: "new-engine", formats: { snapshot: 2, config: 2 } } }));
  await page.goto("/#/lpo");
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText(/newer version.*reload/i)).toBeVisible();
});

test("a confirmed Worker comment renders from read-back until the shared record catches up", async ({ page }) => {
  const COMMENT_URL = "https://github.com/o/r/pull/1#issuecomment-11";
  const BODY = "Readback renders me.";
  let real: { sets: Array<{ id: string; documents: Array<{ id: string; base: { sha: string } }>; proposals: Array<{ number: number; comments: unknown[] }> }> } | null = null;
  const sharedComment = { by: { name: "Alex" }, createdAt: "2026-11-15T20:00:00Z", body: BODY, url: COMMENT_URL };
  // Snapshot loads are counted, not read from mutable test state: the first
  // load boots the page, the second is the older shared record (comment still
  // unshared), the third and later contain the matching comment url.
  let snapshotLoads = 0;
  await page.route("**/data/snapshot.json", async (route) => {
    snapshotLoads++;
    const caughtUp = snapshotLoads >= 3;
    const res = await route.fetch();
    const json = await res.json();
    real ??= JSON.parse(JSON.stringify(json));
    json.access = "worker";
    json.generatedAt = caughtUp ? "2026-11-16T00:00:00Z" : "2026-11-01T00:00:00Z";
    json.sets.find((s: { id: string }) => s.id === "lpo").proposals.find((p: { number: number }) => p.number === 1).comments = caughtUp ? [sharedComment] : [];
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Alex", admin: false, roles: { lpo: "alternate" } } }));
  let posted = 0;
  await page.route("**/api/comment", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ set: "lpo", number: 1, body: BODY });
    posted++;
    await route.fulfill({ status: 201, json: { ok: true, url: COMMENT_URL } });
  });
  await page.route("**/api/proposal/1", async (route) => {
    const set = real!.sets.find((s) => s.id === "lpo")!;
    const base = set.proposals.find((p) => p.number === 1)!;
    await route.fulfill({
      json: {
        set: "lpo",
        documents: Object.fromEntries(set.documents.map((d) => [d.id, d.base.sha])),
        proposal: { ...base, comments: [...base.comments, { by: { name: "Alex" }, createdAt: "2026-11-15T20:00:00Z", body: BODY, url: COMMENT_URL }] },
      },
    });
  });
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill(BODY);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Saved; awaiting shared update")).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  await expect(page.locator("article.comment", { hasText: BODY })).toBeVisible();
  await page.getByRole("button", { name: "Refresh shared record" }).click();
  await expect(page.locator("article.comment", { hasText: BODY })).toBeVisible();
  await expect(page.getByText("Saved; awaiting shared update")).toBeVisible();
  expect(posted).toBe(1);
  await page.getByRole("button", { name: "Refresh shared record" }).click();
  await expect(page.getByText("Saved; awaiting shared update")).toHaveCount(0);
  await expect(page.locator("article.comment", { hasText: BODY })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});

test("a confirmed comment with a failed read-back keeps its draft until Refresh", async ({ page }) => {
  const COMMENT_URL = "https://github.com/o/r/pull/1#issuecomment-12";
  const BODY = "Refresh me please.";
  let real: { sets: Array<{ id: string; documents: Array<{ id: string; base: { sha: string } }>; proposals: Array<{ number: number; comments: unknown[] }> }> } | null = null;
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    real ??= JSON.parse(JSON.stringify(json));
    json.access = "worker";
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Alex", admin: false, roles: { lpo: "alternate" } } }));
  let posted = 0;
  await page.route("**/api/comment", async (route) => {
    posted++;
    await route.fulfill({ status: 201, json: { ok: true, url: COMMENT_URL } });
  });
  let readbackOk = false;
  await page.route("**/api/proposal/1", async (route) => {
    if (!readbackOk) {
      await route.fulfill({ status: 502, json: { ok: false } });
      return;
    }
    const set = real!.sets.find((s) => s.id === "lpo")!;
    const base = set.proposals.find((p) => p.number === 1)!;
    await route.fulfill({
      json: {
        set: "lpo",
        documents: Object.fromEntries(set.documents.map((d) => [d.id, d.base.sha])),
        proposal: { ...base, comments: [...base.comments, { by: { name: "Alex" }, createdAt: "2026-11-15T20:00:00Z", body: BODY, url: COMMENT_URL }] },
      },
    });
  });
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill(BODY);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Saved, but the display could not be refreshed")).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue(BODY);
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  readbackOk = true;
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByText("Saved; awaiting shared update")).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  await expect(page.locator("article.comment", { hasText: BODY })).toBeVisible();
  expect(posted).toBe(1);
});

test("an unconfirmed Worker comment keeps its draft and never confirms by body match", async ({ page }) => {
  const BODY = "Uncertain draft here.";
  let sharedComments: unknown[] = [];
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.access = "worker";
    json.sets.find((s: { id: string }) => s.id === "lpo").proposals.find((p: { number: number }) => p.number === 1).comments = sharedComments;
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Alex", admin: false, roles: { lpo: "alternate" } } }));
  let posted = 0;
  await page.route("**/api/comment", async (route) => {
    posted++;
    await route.fulfill({ status: 502, json: { ok: false } });
  });
  await page.route("**/api/proposal/1", async (route) => {
    await route.fulfill({ status: 502, json: { ok: false } });
  });
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill(BODY);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("The result could not be confirmed. Refresh and check the record; contact an admin before trying again.")).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue(BODY);
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  sharedComments = [{ by: { name: "Sam" }, createdAt: "2026-11-15T20:00:00Z", body: BODY, url: "https://github.com/o/r/pull/1#issuecomment-99" }];
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue(BODY);
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  await expect(page.getByText("Saved; awaiting shared update")).toHaveCount(0);
  await expect(page.locator("article.comment", { hasText: BODY })).toBeVisible();
  expect(posted).toBe(1);
});

test("comment drafts and receipt states stay with their proposal", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.access = "worker";
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", (route) => route.fulfill({ json: { name: "Alex", admin: false, roles: { lpo: "alternate" } } }));
  await page.route("**/api/comment", (route) => route.fulfill({ status: 502, json: { ok: false } }));
  await page.route("**/api/proposal/1", (route) => route.fulfill({ status: 502, json: { ok: false } }));
  await page.goto("/#/lpo/p/1");
  await page.getByLabel("Add a comment").fill("Proposal one draft.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("The result could not be confirmed. Refresh and check the record; contact an admin before trying again.")).toBeVisible();
  await page.goto("/#/lpo/p/2");
  await expect(page.getByText("The result could not be confirmed. Refresh and check the record; contact an admin before trying again.")).toHaveCount(0);
  await expect(page.getByText("Saved; awaiting shared update")).toHaveCount(0);
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  await page.getByLabel("Add a comment").fill("Proposal two draft.");
  await page.goto("/#/lpo/p/1");
  await expect(page.getByText("The result could not be confirmed. Refresh and check the record; contact an admin before trying again.")).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveValue("Proposal one draft.");
  await page.goto("/#/lpo/p/2");
  await expect(page.getByLabel("Add a comment")).toHaveValue("Proposal two draft.");
});

test("worker identity shows only the signed-in caller and gates Admin", async ({ page }) => {
  let admin = false;
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.access = "worker";
    await route.fulfill({ response: res, json });
  });
  await page.route("**/api/session", async (route) => {
    await route.fulfill({ json: { name: "Jane Doe", admin, roles: { lpo: "member" } } });
  });
  await page.goto("/#/lpo");
  await expect(page.getByRole("button", { name: /signed in as Jane Doe/i })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toHaveCount(0);
  admin = true;
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" })).toBeVisible();
});

test("status appearance follows explicit decision meaning and leaves legacy meaning unknown", async ({ page }) => {
  let legacy = false;
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    if (legacy) json.v = 1;
    const set = json.sets.find((s: { id: string }) => s.id === "lpo");
    set.config.statuses.push(
      { id: "ordinary-reserved", label: "Reserved workflow", applies_to: ["proposal"], roles: ["chair"], in_package: true },
      { id: "decision-open", label: "Open decision", applies_to: ["proposal"], decided: true },
    );
    set.proposals[0].status = "ordinary-reserved";
    set.proposals[1].status = "decision-open";
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const ordinary = page.locator("main span.chip", { hasText: "Reserved workflow" }).first();
  const decision = page.locator("main span.chip", { hasText: "Open decision" }).first();
  await expect(ordinary).not.toHaveClass(/is-gold|is-decided/);
  await expect(decision).toHaveClass(/is-decided/);
  legacy = true;
  await page.reload();
  await expect(decision).not.toHaveClass(/is-gold|is-decided/);
});

test("decided chip carries its vote", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const set = json.sets.find((s: { id: string }) => s.id === "lpo");
    const p = set.proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Recommended");
  await expect(chip).toContainText("9–3–1");
});

test("phone chip drops the vote and keeps the label", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets.find((s: { id: string }) => s.id === "lpo").proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toContainText("Recommended");
  await expect(chip.locator(".vote")).toBeHidden();
});

test("phone set name truncates to one line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/lpo");
  const name = page.getByRole("banner").locator(".set-name");
  await expect(name).toBeVisible();
  const flat = await name.evaluate((e) => {
    const bar = e.closest("header")!;
    return {
      wrap: getComputedStyle(e).whiteSpace,
      clipped: getComputedStyle(e).textOverflow,
      barFits: bar.scrollWidth <= bar.clientWidth + 1,
    };
  });
  expect(flat.wrap).toBe("nowrap");
  expect(flat.clipped).toBe("ellipsis");
  expect(flat.barFits).toBe(true);
});

test("row vote follows the list's width, not the viewport", async ({ page }) => {
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets.find((s: { id: string }) => s.id === "lpo").proposals[0];
    p.status = "recommended";
    p.statusHistory = [{ status: "recommended", tally: { yes: 9, no: 3, abstain: 1 } }];
    await route.fulfill({ response: res, json });
  });
  // 660px viewport: wider than 40rem, but the list inside it is narrower than 40rem.
  await page.setViewportSize({ width: 660, height: 900 });
  await page.goto("/#/lpo");
  const chip = page.locator("main .chip.is-gold").first();
  await expect(chip).toContainText("Recommended");
  const listWidth = await page.locator("ul.rows").first().evaluate((e) => e.getBoundingClientRect().width);
  expect(listWidth).toBeLessThan(640);
  await expect(chip.locator(".vote")).toBeHidden();
  // 720px viewport: the list is at least 40rem wide, so the vote shows.
  await page.setViewportSize({ width: 720, height: 900 });
  await expect(chip.locator(".vote")).toBeVisible();
  await expect(chip).toContainText("9–3–1");
});
