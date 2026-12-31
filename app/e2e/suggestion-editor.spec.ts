import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, patch, signIn } from "./helpers";

const proposalPath = "/#/birthday-party/p/4.2";
const discussion = {
  dataVersion: 1,
  idea: null,
  revision: 1,
  wordingFrom: 1,
  lock: "draft",
  canEdit: false,
  canDismiss: false,
  canResolve: false,
  canSuggest: true,
  proposer: "other",
  replies: [],
};

test("the field opens with the second occurrence of a highlighted phrase selected", async ({ page }) => {
  await signIn(page);
  const original = "A quorum of the Executive Committee is one-fourth of its members.";
  const phrase = "one-fourth";
  const repeated = original.replace(phrase, `${phrase} or ${phrase}`);
  await patch(page, (json) => {
    const doc = birthdayParty(json).documents[0].base;
    doc.text = doc.text.replace(original, repeated);
  });
  await page.goto("/#/birthday-party/text");
  const line = page.locator(".doc .line", { hasText: repeated });
  await line.scrollIntoViewIfNeeded();
  await line.evaluate((element, text) => {
    const node = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
    const start = node.textContent!.lastIndexOf(text);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, phrase);
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(new RegExp(repeated.replace(".", "\\.")));
  await expect
    .poll(() =>
      field.evaluate((el: HTMLTextAreaElement) => ({
        index: el.selectionStart - el.value.lastIndexOf("one-fourth"),
        selection: el.value.slice(el.selectionStart, el.selectionEnd),
      })),
    )
    .toEqual({ index: 0, selection: phrase });
});

test("a phone can save a suggestion without scrolling, and the Suggest window offers no Amend", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions: [] } }));
  await page.route("**/api/wording-suggestions", (route) => route.fulfill({ status: 201, json: { ok: true, dataVersion: 2 } }));
  await page.goto(proposalPath);
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  const field = sheet.getByLabel("Replacement wording");
  await expect(field).toBeFocused();
  const save = sheet.getByRole("button", { name: "Save suggested wording" });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(save).toHaveAttribute("title", "Save a suggestion only. The proposal does not change, and no amendment is filed.");
  // Amend sits with the page's actions, not in this window (SPEC §9).
  await expect(sheet.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
  await field.fill("Send the notice electronically.");
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  const suggestions = page.getByRole("region", { name: "Suggested wording (committee only)" });
  await expect(suggestions.getByRole("status")).toHaveText("Suggested wording saved. Only people on the committee can see it.");
  await expect(suggestions.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});

test("the suggestion preview follows each edit and the insertion stays highlighted on return", async ({ page }) => {
  await signIn(page);
  let suggestions: unknown[] = [];
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions } }));
  await page.route("**/api/wording-suggestions", (route) => {
    const { suggestionId, sourceRev, range, replacement } = route.request().postDataJSON();
    suggestions = [{ suggestionId, sourceRev, range, replacement, excerpt, author: "E2E Member", disposition: "open" }];
    return route.fulfill({ status: 201, json: { ok: true, dataVersion: 1 } });
  });
  await page.goto(proposalPath);
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  const field = sheet.getByLabel("Replacement wording");
  await expect(field).toBeFocused();
  const excerpt = await field.inputValue();
  const first = excerpt.replaceAll("forty-five", "sixty");
  const latest = excerpt.replaceAll("forty-five", "ninety");
  await field.fill(first);
  await expect(sheet.locator("ins").first()).toHaveText("sixty");
  await field.fill(latest);
  await expect(sheet.locator("ins").first()).toHaveText("ninety");
  await sheet.getByRole("button", { name: "Save suggested wording" }).click();
  const saved = page.locator("article[id^='wording-']");
  await expect(saved.locator("ins").first()).toHaveText("ninety");
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("button", { name: /^All \d+$/ })).toBeVisible();
  await expect(saved).toHaveCount(0);
  await page.goto(proposalPath);
  await expect(saved.locator("ins").first()).toHaveText("ninety");
});

test("reviewing a suggestion on the current wording shows no review box already ticked", async ({ page }) => {
  await signIn(page);
  let suggestions: unknown[] = [];
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, canEdit: true, suggestions } }));
  await page.route("**/api/wording-suggestions", (route) => {
    const { suggestionId, sourceRev, range, replacement } = route.request().postDataJSON();
    suggestions = [{ suggestionId, sourceRev, range, replacement, excerpt: "x", author: "Ines", disposition: "open" }];
    return route.fulfill({ status: 201, json: { ok: true, dataVersion: 1 } });
  });
  await page.goto(proposalPath);
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  const field = sheet.getByLabel("Replacement wording");
  await field.fill((await field.inputValue()).replaceAll("forty-five", "sixty"));
  await sheet.getByRole("button", { name: "Save suggested wording" }).click();
  await page.locator("article[id^='wording-']").getByRole("button", { name: "Review", exact: true }).click();
  const review = page.getByRole("dialog", { name: /Review/ });
  await expect(review.getByRole("checkbox", { name: /I reviewed this replacement/ })).toHaveCount(0);
  await expect(review.getByRole("button", { name: "Accept reviewed wording" })).toBeEnabled();
});

test("a suggestion cannot be accepted or reviewed while an amendment is under consideration, and says why", async ({ page }) => {
  await signIn(page);
  let suggestions: unknown[] = [];
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({ json: { ...discussion, canEdit: true, canDismiss: true, amendmentPending: true, suggestions } }),
  );
  await page.route("**/api/wording-suggestions", (route) => {
    const { suggestionId, sourceRev, range, replacement } = route.request().postDataJSON();
    suggestions = [{ suggestionId, sourceRev, range, replacement, excerpt: "x", author: "Ines", disposition: "open" }];
    return route.fulfill({ status: 201, json: { ok: true, dataVersion: 1 } });
  });
  await page.goto(proposalPath);
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  const field = sheet.getByLabel("Replacement wording");
  await field.fill((await field.inputValue()).replaceAll("forty-five", "sixty"));
  await sheet.getByRole("button", { name: "Save suggested wording" }).click();
  const saved = page.locator("article[id^='wording-']");
  await expect(saved.getByText("This can be accepted once the amendment under consideration is decided.")).toBeVisible();
  await expect(saved.getByRole("button", { name: /^(Accept|Review)/ })).toHaveCount(0);
  await expect(saved.getByRole("button", { name: /^(Decline|Dismiss)/ })).toBeVisible();
});

test("a suggestion on a proposal behind its text can be declined, not accepted or reviewed, and says why", async ({ page }) => {
  await signIn(page);
  const range = { docId: "bylaws", sha: "0".repeat(64), start: 0, end: 1 };
  const suggestion = { suggestionId: "s1", sourceRev: 1, range, replacement: "New.", excerpt: "Old.", author: "Ines", disposition: "open" };
  const record = { ...discussion, canEdit: true, canDismiss: true, canSuggest: false, behind: true, suggestions: [suggestion] };
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: record }));
  await page.goto(proposalPath);
  const saved = page.locator("article[id^='wording-']");
  await expect(saved.getByText("This can’t be accepted: the text it was written on has changed.")).toBeVisible();
  await expect(saved.getByRole("button", { name: /^(Accept|Review)/ })).toHaveCount(0);
  await expect(saved.getByRole("button", { name: "Decline" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Suggest wording", exact: true })).toHaveCount(0);
});

for (const [when, over, why] of [
  ["falls behind its text", { behind: true }, "This proposal is on an earlier text. It must be updated before wording can be suggested."],
  ["is decided", { lock: "decided" }, "Wording can no longer be suggested here. Copy your words or discard the draft."],
] as const)
  test(`an unsent suggestion stays within reach once the proposal ${when}, with why it cannot be sent`, async ({ page }) => {
    await signIn(page);
    let closed = false;
    await page.route("**/api/passage-ideas?*", (route) =>
      route.fulfill({ json: { ...discussion, suggestions: [], ...(closed && { canSuggest: false, ...over }) } }),
    );
    await page.goto(proposalPath);
    await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Suggest wording" });
    const field = sheet.getByLabel("Replacement wording");
    await field.fill("My unsent words.");
    await sheet.getByRole("button", { name: "Return to passage" }).click();
    closed = true;
    await page.reload();
    const panel = page.getByRole("region", { name: "Suggested wording (committee only)" });
    await expect(panel.getByText(why)).toBeVisible();
    await panel.getByRole("button", { name: "Resume your draft" }).click();
    await expect(sheet.getByText(why)).toBeVisible();
    await expect(field).toHaveValue("My unsent words.");
    await expect(sheet.getByRole("button", { name: "Save suggested wording" })).toBeDisabled();
    await sheet.getByRole("button", { name: "Discard draft" }).click();
    await expect(page.getByRole("button", { name: "Resume your draft" })).toHaveCount(0);
  });

/** Selects `phrase` inside the first paragraph that contains `inside`, as a mouse selection would. */
async function selectIn(page: Page, inside: string, phrase: string) {
  await page
    .locator("p", { hasText: inside })
    .first()
    .evaluate((el, words) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(words);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + words.length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
        el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        return;
      }
    }, phrase);
}

test("selecting words in a redline's changed sentence opens the suggestion on that sentence, not a search of the document", async ({
  page,
}) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions: [] } }));
  await page.goto(proposalPath);
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  await selectIn(page, "may vote on nominations", "may vote on nominations");
  await page.locator(".selection-menu").getByRole("button", { name: "Suggest wording" }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  await expect(sheet.getByLabel("Replacement wording")).toHaveValue("may vote on nominations");
  await expect(sheet.getByLabel("Find a passage")).toHaveCount(0);
});

test("the page button offers a changed sentence, not a changed heading's markup", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const lines: string[] = set.documents[0].base.text.split("\n");
    const at = lines.findIndex((line) => line.startsWith("### "));
    set.proposals.find((p: { id: string }) => p.id === "4.2").edits.bylaws.unshift([at, at + 1, [`${lines[at]} (revised)`]]);
  });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions: [] } }));
  await page.goto(proposalPath);
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const field = page.getByRole("dialog", { name: "Suggest wording" }).getByLabel("Replacement wording");
  await expect(field).toHaveValue(/forty-five days/);
  await expect(field).not.toHaveValue(/^#/);
});

test("a proposal that adds a numbered section still opens the suggestion on the selected words", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    // Filed as typed, without "Sec. 6.": the redline shows the number it will take, and the selection must still map to the filed lines.
    birthdayParty(json).proposals.find((p: { id: string }) => p.id === "9").edits.bylaws[0][2][1] = "### Absences and Vacated Seats";
  });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions: [] } }));
  await page.goto("/#/birthday-party/p/9");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  await expect(page.getByRole("heading", { name: /Sec\. 6\. Absences and Vacated Seats/ }).first()).toBeVisible();
  await selectIn(page, "misses three regular meetings", "misses three regular meetings");
  await page.locator(".selection-menu").getByRole("button", { name: "Suggest wording" }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  await expect(sheet.getByLabel("Replacement wording")).toHaveValue("misses three regular meetings");
  await expect(sheet.getByLabel("Find a passage")).toHaveCount(0);
});

test("words in the context above an insertion do not borrow a phrase from the changed lines", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions: [] } }));
  await page.goto("/#/birthday-party/p/9");
  await page.getByRole("radio", { name: "Redline" }).check({ force: true });
  // "Executive Committee" ends the context paragraph above the insertion and appears once in the inserted wording.
  await expect(page.locator("p.insertion-context")).toContainText("A quorum of the Executive Committee");
  await selectIn(page, "A quorum of the Executive Committee", "Executive Committee");
  await page.locator(".selection-menu").getByRole("button", { name: "Suggest wording" }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  await expect(sheet.getByLabel("Find a passage")).toHaveValue("Executive Committee");
});
