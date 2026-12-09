import { expect, test } from "@playwright/test";
import { birthdayParty, patch, signIn, fileNow } from "./helpers";

const proposalPath = "/#/birthday-party/p/4.2";
const discussion = {
  dataVersion: 1,
  idea: null,
  revision: 1,
  currentRevision: 1,
  lock: "draft",
  canEdit: false,
  canDismiss: false,
  canResolve: false,
  canSuggest: true,
  replies: [],
};

test("opening the editor selects the second occurrence of a highlighted phrase inside its paragraph", async ({ page }) => {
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
  await page.locator(".selection-menu").getByRole("button", { name: "Suggest wording" }).click();
  await fileNow(page);
  const field = page.getByRole("region", { name: "Propose a change" }).getByLabel("Your wording");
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

test("a phone can save a suggestion without scrolling and can Amend before or after saving", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 560 });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: { ...discussion, suggestions: [] } }));
  await page.route("**/api/wording-suggestions", (route) => route.fulfill({ status: 201, json: { ok: true, dataVersion: 2 } }));
  await page.goto(proposalPath);
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Suggest wording" });
  const field = sheet.getByLabel("Replacement wording");
  await expect(field).toBeFocused();
  const save = sheet.getByRole("button", { name: "Save suggestion" });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByText("Saving a suggestion does not change the proposal or file an amendment.")).toBeVisible();
  await sheet.getByRole("button", { name: "Amend", exact: true }).click();
  await page.getByRole("dialog", { name: "Amend #4.2" }).getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Suggest wording", exact: true }).click();
  await field.fill("Send the notice electronically.");
  await expect(save).toBeInViewport({ ratio: 1 });
  await save.click();
  const suggestions = page.getByRole("region", { name: "Committee wording suggestions" });
  await expect(suggestions.getByRole("status")).toHaveText("Suggestion saved.");
  await suggestions.getByRole("button", { name: "Amend", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Amend #4.2" })).toBeVisible();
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
  await sheet.getByRole("button", { name: "Save suggestion" }).click();
  const saved = page.locator("article[id^='wording-']");
  await expect(saved.locator("ins").first()).toHaveText("ninety");
  await page.goto("/#/birthday-party");
  await expect(saved).toHaveCount(0);
  await page.goto(proposalPath);
  await expect(saved.locator("ins").first()).toHaveText("ninety");
});
