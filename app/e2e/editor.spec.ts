import { expect, test } from "@playwright/test";
import { existingSession, join, mockApi } from "./helpers";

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
  const para = editor.getByLabel("Your wording");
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
    await existingSession(page);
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
  await dialog.getByLabel("Your wording").fill("Draft wording that must survive failure.");
  await dialog.getByLabel("Title").fill("Draft title");
  await dialog.getByRole("button", { name: "Amend #4.2" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Your wording")).toHaveValue("Draft wording that must survive failure.");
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
  await dialog.getByLabel("Your wording").fill("My retained draft.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("409");
  await expect(dialog.getByLabel("Your wording")).toHaveValue("My retained draft.");
  await expect(dialog.getByRole("region", { name: "Upstream change" })).toContainText("Fresh upstream wording.");
});

test("401 during edit discards access and preserves draft", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**/contents/**", route => route.fulfill({ status: 401, json: { message: "Unauthorized" } }));
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Edit #4.2" });
  await dialog.getByLabel("Your wording").fill("My retained draft.");
  await dialog.getByRole("button", { name: "Save edit" }).click();
  await expect(dialog.getByRole("alert")).toContainText("401");
  await expect(dialog.getByLabel("Your wording")).toHaveValue("My retained draft.");
  await expect(dialog.getByRole("button", { name: "Save edit" })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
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
  await dialog.getByLabel("Your wording").fill("Edited branch wording.");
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
  await dialog.getByLabel("Your wording").fill("New proposed quorum wording.");
  await dialog.getByRole("button", { name: "Show full article" }).click();
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await dialog.getByRole("button", { name: "Show affected section" }).click();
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
  await dialog.getByLabel("Your wording").fill("Draft wording ".repeat(160));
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
    await existingSession(page);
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

 test("preview shows context and expands without changing wording", async ({ page }) => {
    await existingSession(page);
  await page.goto("/#/lpo/text");
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  const wording = dialog.getByLabel("Your wording");
  const value = await wording.inputValue();
  const preview = dialog.getByRole("region", { name: "Preview of change" });
  await expect(preview.getByText("No changes yet.")).toBeVisible();
  await expect(preview.locator("h2").first()).toBeVisible();
  await expect(preview.locator("h3").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await expect(wording).toHaveValue(value);
  await wording.fill(value + " Additional wording.");
  await expect(preview.getByText("Additional wording.")).toBeVisible();
});

for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  test(`wording grows within viewport at ${viewport.width}px`, async ({ page }) => {
    await existingSession(page);
    await page.setViewportSize(viewport);
    await page.goto("/#/lpo/text");
    await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
    await page.getByRole("button", { name: "Propose a change" }).click();
    const dialog = page.getByRole("dialog", { name: "Propose a change" });
    const wording = dialog.getByLabel("Your wording");
    const initial = await wording.evaluate(el => ({ height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width }));
    await wording.fill(Array.from({ length: 40 }, (_, i) => `Draft line ${i}`).join("\n"));
    const long = await wording.evaluate(el => ({ height: el.getBoundingClientRect().height, width: el.getBoundingClientRect().width, scroll: el.scrollHeight, client: el.clientHeight }));
    expect(long.height).toBeGreaterThan(initial.height);
    expect(long.height).toBeLessThanOrEqual(viewport.height * 0.46);
    expect(long.scroll).toBeGreaterThan(long.client);
    expect(Math.abs(long.width - initial.width)).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  });
}

test("preview navigation preserves reading position while wording changes", async ({ page }) => {
    await existingSession(page);
  await page.goto("/#/lpo/text");
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Propose a change" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  const pane = dialog.getByRole("region", { name: "Preview of change" });
  const marker = pane.locator("[data-editor-preview-focus]").first();
  await expect(marker).toBeVisible();
  await expect.poll(() => marker.evaluate(el => { const p = el.closest("[role=region]")!.getBoundingClientRect(), r = el.getBoundingClientRect(); return r.bottom > p.top && r.top < p.bottom; })).toBe(true);
  await dialog.getByRole("button", { name: "Show full document" }).click();
  await pane.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const back = dialog.getByRole("button", { name: "Back to change" });
  await expect(back).toBeVisible();
  const before = await pane.evaluate(el => el.scrollTop);
  const wording = dialog.getByLabel("Your wording");
  await wording.fill((await wording.inputValue()) + " Added sentence.");
  expect(Math.abs(await pane.evaluate(el => el.scrollTop) - before)).toBeLessThan(2);
  await back.click();
  await expect(back).toBeHidden();
  const visible = await marker.evaluate(el => { const p = el.closest('[role=region]')!.getBoundingClientRect(), r = el.getBoundingClientRect(); return r.bottom > p.top && r.top < p.bottom; });
  expect(visible).toBe(true);
  await dialog.getByRole("button", { name: "Show full article" }).click();
  await dialog.getByRole("button", { name: "Show affected section" }).click();
  await expect(wording).toHaveValue(/Added sentence/);
});

for (const quote of ["the", "Unmatched selected wording"]) {
  test(`uncertain selection ${quote} shows actual change in full document`, async ({ page }) => {
    await existingSession(page);
    await page.goto("/#/lpo/text");
    await page.locator(".doc .line").first().evaluate((el, text) => {
      el.textContent = text;
      const range = document.createRange(); range.selectNodeContents(el);
      const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }, quote);
    await page.getByRole("button", { name: "Propose a change" }).click();
    const dialog = page.getByRole("dialog", { name: "Propose a change" });
    await expect(dialog.getByText("The selection could not be located uniquely. Review the full document.")).toBeVisible();
    await dialog.getByLabel("Your wording").fill("Actual changed wording.");
    await expect(dialog.getByRole("region", { name: "Preview of change" }).locator("ins").first()).toContainText("Actual");
  });
}

test("empty-quote amendment locates an appended change", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await page.getByRole("button", { name: "Amend", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Amend #4.2" });
  const wording = dialog.getByLabel("Your wording");
  await expect(wording).toHaveValue("");
  await wording.fill("An appended change.");
  const pane = dialog.getByRole("region", { name: "Preview of change" });
  const marker = pane.locator("[data-editor-preview-focus]").first();
  await expect(marker).toContainText("An appended change.");
  await expect.poll(() => marker.evaluate(el => { const p = el.closest('[role=region]')!.getBoundingClientRect(), r = el.getBoundingClientRect(); return r.bottom > p.top && r.top < p.bottom; })).toBe(true);
});

test("selected text returns to its document after sign in", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lpo/text");
  const wording = "One-fifth of the members of the Executive Committee shall constitute a quorum.";
  await page.getByText(wording, { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Sign in to propose" }).click();
  await page.getByLabel("Your name", { exact: true }).fill("Member");
  await page.getByLabel("Personal access token", { exact: true }).fill("token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page).toHaveURL(/#\/lpo\/text$/);
  await expect.poll(async () => (await page.getByRole("dialog", { name: "Propose a change" }).getByLabel("Your wording").inputValue()).trim()).toBe(wording);
});

test("abandoning sign-in cannot replay a previous selection", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lpo/text");
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Sign in to propose" }).click();
  await page.goBack();
  await expect(page).toHaveURL(/#\/lpo\/text$/);
  await page.goto("/#/lpo/join");
  await page.getByLabel("Your name", { exact: true }).fill("Member");
  await page.getByLabel("Personal access token", { exact: true }).fill("token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page).toHaveURL(/#\/lpo$/);
  await expect(page.getByRole("dialog", { name: "Propose a change" })).toHaveCount(0);
});

test("sign in returns selected wording to the second document", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lp-national/text/special-rules");
  const wording = "Nominations for Party officers shall be from the floor.";
  await page.getByText(wording, { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Sign in to propose" }).click();
  await page.getByLabel("Your name", { exact: true }).fill("Member");
  await page.getByLabel("Personal access token", { exact: true }).fill("token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page).toHaveURL(/#\/lp-national\/text\/special-rules$/);
  await expect.poll(async () => (await page.getByRole("dialog", { name: "Propose a change" }).getByLabel("Your wording").inputValue()).trim()).toBe(wording);
  await expect(page.getByRole("dialog", { name: "Propose a change" })).toContainText("Convention Special Rules of Order");
});

test("failed sign-in retains pending text for retry", async ({ page }) => {
  await mockApi(page);
  await page.route("https://api.github.com/**", route => route.fulfill({ json: { permissions: { push: false } } }), { times: 1 });
  await page.goto("/#/lpo/text");
  await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
  await page.getByRole("button", { name: "Sign in to propose" }).click();
  await page.getByLabel("Your name", { exact: true }).fill("Member");
  await page.getByLabel("Personal access token", { exact: true }).fill("token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("alert")).toContainText("rejected");
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("dialog", { name: "Propose a change" }).getByLabel("Your wording")).toHaveValue(/One-fifth/);
});

for (const exit of ["reload", "set change"]) {
  test(`${exit} clears a pending selection`, async ({ page }) => {
    await mockApi(page);
    await page.goto("/#/lpo/text");
    await page.getByText("One-fifth of the members of the Executive Committee shall constitute a quorum.", { exact: true }).click({ clickCount: 3, position: { x: 5, y: 5 } });
    await page.getByRole("button", { name: "Sign in to propose" }).click();
    if (exit === "reload") await page.reload();
    else { await page.goto("/#/lp-national"); await page.goto("/#/lpo/join"); }
    await page.getByLabel("Your name", { exact: true }).fill("Member");
    await page.getByLabel("Personal access token", { exact: true }).fill("token");
    await page.getByRole("checkbox", { name: /I understand/ }).check();
    await page.getByRole("button", { name: "Join" }).click();
    await expect(page).toHaveURL(/#\/lpo$/);
    await expect(page.getByRole("dialog", { name: "Propose a change" })).toHaveCount(0);
  });
}

test("Combined returns to the selected second document after sign-in", async ({ page }) => {
  await mockApi(page);
  await page.goto("/#/lp-national/combine?sel=4");
  const text = page.locator('[data-doc-id="special-rules"] .doc p').filter({hasText: "Nominations for Party officers shall be from the floor."}).first();
  await text.scrollIntoViewIfNeeded();
  const quote = await text.evaluate(el => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node: Node | null; while ((node = walker.nextNode()) && !(node.textContent ?? "").includes("Nominations for Party officers")) {}
    const range = document.createRange(); range.selectNodeContents(node!);
    const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); return selection.toString();
  });
  await page.getByRole("button", { name: "Sign in to propose" }).click();
  await page.getByLabel("Your name", { exact: true }).fill("Member");
  await page.getByLabel("Personal access token", { exact: true }).fill("token");
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page).toHaveURL(/#\/lp-national\/combine\?sel=4$/);
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await expect(dialog.getByLabel("Your wording")).toHaveValue(quote);
  await expect(dialog).toContainText("Convention Special Rules of Order");
});
