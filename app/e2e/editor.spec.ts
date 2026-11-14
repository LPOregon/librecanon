import { expect, test } from "@playwright/test";
import { join, mockApi } from "./helpers";

test("amend and save", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  const requests: Array<{ url: string; method: string; body: any }> = [];
  page.on("request", req => { if (req.url().startsWith("https://api.github.com/")) requests.push({ url: req.url(), method: req.method(), body: req.postDataJSON() }); });
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await expect(dialog).toBeVisible();
  const editor = dialog.locator("section[aria-label='Proposal editor']");
  const para = editor.getByLabel("Paragraph");
  await para.fill(`${await para.inputValue()}\nAdditional sentence for e2e.`);
  await expect(dialog.getByText("Additional sentence for e2e.")).toBeVisible();
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(editor).toBeHidden();
  const snap = await page.evaluate(async () => (await (await fetch("/data/snapshot.json")).json()).sets.find((s: any) => s.id === "lpo"));
  const parent = snap.proposals.find((p: any) => p.id === "4.2");
  const pr = requests.find(r => r.method === "POST" && r.url.endsWith("/pulls"))!;
  expect(pr.body.base).toBe(parent.headRef);
  expect(pr.body.head).toContain("lpo/p/4.2.a1-");
  const put = requests.find(r => r.method === "PUT" && r.url.includes("/contents/"))!;
  expect(put.url).toContain(`/contents/${snap.config.documents[0].file}`);
  expect(put.body.branch).toBe(pr.body.head);
  expect(Buffer.from(put.body.content, "base64").toString("utf8")).toContain("Additional sentence for e2e.");
});

test("required advisory navigates within the editor without changing route", async ({ page }) => {
  await page.goto("/#/lpo/text");
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  const advisory = dialog.getByText("Missing required:");
  const link = advisory.getByRole("link").first();
  await link.click();
  await expect(page).toHaveURL(/#\/lpo\/text$/);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(await link.textContent() ?? "")).toBeFocused();
});

for (const dismissal of ["Close", "Cancel", "Escape"]) {
  test(`${dismissal} closes editor and allows reopening`, async ({ page }) => {
    await mockApi(page);
    await join(page);
    await page.goto("/#/lpo/p/4.2");
    const opener = page.getByRole("button", { name: "Amend", exact: true }).first();
    await opener.click();
    const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
    await expect(dialog).toBeVisible();
    if (dismissal === "Escape") await page.keyboard.press("Escape");
    else await dialog.getByRole("button", { name: dismissal, exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(dialog).toBeVisible();
  });
}

test("failed amendment preserves draft and displays error", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**/git/refs", route => route.fulfill({ status: 500, json: { message: "Write failed" } }));
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  await dialog.getByLabel("Paragraph").fill("Draft wording that must survive failure.");
  await dialog.getByLabel("Title").fill("Draft title");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Paragraph")).toHaveValue("Draft wording that must survive failure.");
  await expect(dialog.getByLabel("Title")).toHaveValue("Draft title");
});

test("edit conflict reloads upstream text and retains draft", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**/contents/**", async route => {
    if (route.request().method() === "PUT") return route.fulfill({ status: 409, json: {} });
    return route.fulfill({ json: { content: btoa("Fresh upstream wording.") } });
  });
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Paragraph").fill("My retained draft.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("409");
  await expect(dialog.getByLabel("Paragraph")).toHaveValue("My retained draft.");
  await expect(dialog.getByRole("region", { name: "Upstream change" })).toContainText("Fresh upstream wording.");
});

test("401 during edit discards access and preserves draft", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**/contents/**", route => route.fulfill({ status: 401, json: { message: "Unauthorized" } }));
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Paragraph").fill("My retained draft.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("401");
  await expect(dialog.getByLabel("Paragraph")).toHaveValue("My retained draft.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.goto("/#/lpo/join");
  await expect(page.getByLabel("Personal access token")).toBeVisible();
});

test("edit comment posts to its proposal and validates empty comment", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  const comment = dialog.getByLabel("Comment");
  await dialog.getByRole("button", { name: "Comment", exact: true }).click();
  await expect(comment).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.locator(`#${await comment.getAttribute("aria-describedby")}`)).toContainText("Write the comment first.");
  await comment.fill("A retained comment.");
  const request = page.waitForRequest(req => req.method() === "POST" && /\/issues\/\d+\/comments$/.test(req.url()));
  await dialog.getByRole("button", { name: "Comment", exact: true }).click();
  const posted = await request;
  const number = await page.evaluate(async () => (await (await fetch('/data/snapshot.json')).json()).sets.find((s: any) => s.id === 'lpo').proposals.find((p: any) => p.id === '4.2').number);
  expect(posted.url()).toContain(`/issues/${number}/comments`);
  expect(posted.postDataJSON()).toEqual({ body: "A retained comment.\n" });
  await expect(dialog).toBeHidden();
});

test("unchanged proposal is rejected without closing", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/text");
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog).toBeVisible();
});

test("edit writes changed text to the proposal branch", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  const snap = await page.evaluate(async () => (await (await fetch("/data/snapshot.json")).json()).sets.find((s: any) => s.id === "lpo"));
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Paragraph").fill("Edited branch wording.");
  const request = page.waitForRequest(req => req.method() === "PUT" && req.url().includes("/contents/"));
  await dialog.getByRole("button", { name: "Save edit" }).click();
  const put = await request;
  expect(put.url()).toContain(`/contents/${snap.config.documents[0].file}`);
  expect(put.postDataJSON().branch).toBe(snap.proposals.find((p: any) => p.id === "4.2").headRef);
  expect(Buffer.from(put.postDataJSON().content, "base64").toString("utf8")).toContain("Edited branch wording.");
  await expect(dialog).toBeHidden();
});

test("edit title/body patches the proposal PR", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  const number = await page.evaluate(async () => (await (await fetch("/data/snapshot.json")).json()).sets.find((s: any) => s.id === "lpo").proposals.find((p: any) => p.id === "4.2").number);
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  const request = page.waitForRequest(req => req.method() === "PATCH" && req.url().endsWith(`/pulls/${number}`));
  await dialog.getByRole("button", { name: "Save title/body" }).click();
  const patch = await request;
  expect(patch.postDataJSON().title).toMatch(/^#4\.2 /);
  expect(patch.postDataJSON().body).toContain("4.2");
  await expect(dialog).toBeHidden();
});

test("new proposal writes the selected document from main", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/text");
  const snap = await page.evaluate(async () => (await (await fetch("/data/snapshot.json")).json()).sets.find((s: any) => s.id === "lpo"));
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  for (const section of snap.config.template) await expect(dialog.getByLabel(section.heading)).toBeVisible();
  await expect(dialog.getByLabel("Title", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Id", { exact: true })).toBeVisible();
  await dialog.getByLabel("Paragraph").fill("New proposed quorum wording.");
  await dialog.getByLabel("Title").fill("Quorum wording");
  await dialog.getByLabel("Id", { exact: true }).fill("test-id");
  const prRequest = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/pulls"));
  const putRequest = page.waitForRequest(req => req.method() === "PUT" && req.url().includes("/contents/"));
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  const pr = await prRequest;
  const put = await putRequest;
  expect(pr.postDataJSON()).toMatchObject({ base: "main", head: "lpo/p/test-id-quorum-wording", title: "#test-id Quorum wording" });
  expect(put.url()).toContain(`/contents/${snap.config.documents[0].file}`);
  expect(put.postDataJSON().branch).toBe("lpo/p/test-id-quorum-wording");
  expect(Buffer.from(put.postDataJSON().content, "base64").toString("utf8")).toContain("New proposed quorum wording.");
  await expect(dialog).toBeHidden();
});

test("long upstream text fits the 360px reduced-motion editor with reachable footer", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockApi(page);
  await join(page);
  const upstream = "Upstream wording ".repeat(180);
  await page.route("https://api.github.com/**/contents/**", async route => {
    if (route.request().method() === "PUT") return route.fulfill({ status: 409, json: {} });
    return route.fulfill({ json: { content: btoa(upstream) } });
  });
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Paragraph").fill("Draft wording ".repeat(160));
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("region", { name: "Upstream change" })).toContainText(upstream);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await dialog.locator(".body").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeInViewport();
  await page.screenshot({ path: "/tmp/slice8-shots/long-upstream-360-reduced.png" });
});

test("long selected quote wraps inside the 360px editor", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#/lpo/text");
  await page.locator(".doc .line").first().evaluate(el => {
    el.textContent = "Selected rule wording ".repeat(150);
    const range = document.createRange(); range.selectNodeContents(el);
    const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await expect(dialog.locator("blockquote")).toContainText("Selected rule wording");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await page.screenshot({ path: "/tmp/slice8-shots/long-quote-360-reduced.png" });
});
