// Words written on the adopted text once that text has moved: the suggestion's card and page, and what the import changed (SPEC §9, §19).
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

const EARLIER = "0".repeat(64);
const IDEA = "33333333-3333-4333-8333-333333333333";
const NOW = "is one-fourth of its members";

const textOf = (page: Page): Promise<{ sha: string; text: string }> =>
  page.request
    .get("/data/snapshot.json")
    .then((r) => r.json())
    .then((json) => json.sets.find((s: any) => s.id === "birthday-party").documents.find((d: any) => d.id === "bylaws").base);

/** One suggestion by the reader, "one-third", written when the quorum sentence read `was`; or, with no `was`, a comment. */
async function mockIdea(page: Page, opts: { was?: string; mine?: boolean; canFile?: boolean; replies?: any[] } = {}) {
  const { sha, text } = await textOf(page);
  const line = text.split("\n").findIndex((l) => l.includes(NOW));
  const earlier = text.replace(NOW, opts.was ?? NOW).replace("---\n", '---\nsource: "Office binder"\n');
  const changes = opts.was ? [{ docId: "bylaws", baseSha: EARLIER, text: earlier.replace(opts.was, "is one-third of its members") }] : [];
  const at = earlier.split("\n").findIndex((l) => l.includes(opts.was ?? NOW));
  const excerpt = earlier.split("\n")[at]!;
  const idea = {
    ideaId: IDEA,
    anchor: opts.was ? { docId: "bylaws", sha: EARLIER, start: at, end: at + 1 } : { docId: "bylaws", sha, start: line, end: line + 1 },
    title: opts.was ? "A larger quorum" : "Is this enough?",
    author: "Dev Anand",
    at: "2026-03-20T12:00:00Z",
    question: opts.was ? "" : "Is this enough?",
    resolvedAt: null,
    filed: null,
  };
  const earlierTexts = opts.was ? { [EARLIER]: earlier } : undefined;
  await page.route("**/api/passage-ideas?*", (route) => {
    if (new URL(route.request().url()).searchParams.has("doc"))
      return route.fulfill({
        json: {
          dataVersion: 1,
          ideas: [{ ...idea, ...(opts.was && { changes, earlierExcerpt: excerpt }), ...(opts.mine && { mine: true }) }],
          earlierTexts,
        },
      });
    const draft = { title: idea.title, changes, sections: [], alternatives: [], blanks: {} };
    return route.fulfill({
      json: {
        dataVersion: 1,
        revision: 1,
        wordingFrom: 1,
        lock: "draft",
        idea: { ...idea, excerpt, draft, revision: 1, resolvedBy: null, revisions: [] },
        replies: opts.replies ?? [],
        suggestions: [],
        canEdit: false,
        canDismiss: false,
        canSuggest: false,
        canResolve: true,
        canFile: !!opts.canFile,
        ...(opts.mine && { mine: true }),
        earlierTexts,
      },
    });
  });
  return { earlier };
}
const role = (as: string) => ({ roles: { "birthday-party": as } });

test("a suggestion whose passage did not change is drawn on today's text and files the placed wording", async ({ page }) => {
  await signIn(page, role("chair"));
  await mockIdea(page, { was: NOW, canFile: true });
  const { sha } = await textOf(page);
  let sent: any;
  await page.route("**/api/passage-ideas/*/file", (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 409, json: { error: "stale-base" } });
  });
  await page.goto(`/#/birthday-party/idea/${IDEA}`);
  await expect(page.getByRole("heading", { name: "Suggested wording", exact: true }).first()).toBeVisible();
  await expect(page.locator("main ins").first()).toHaveText(/one-third/);
  await expect(page.locator("main")).not.toContainText("Office binder");
  await page.getByRole("button", { name: "File proposal" }).click();
  const sheet = page.getByRole("dialog", { name: "File proposal" });
  await sheet.getByLabel("Title").fill("A larger quorum");
  await sheet.getByRole("textbox", { name: "Why?" }).fill("Too few show up.");
  await sheet.getByRole("button", { name: "File proposal" }).click();
  await expect.poll(() => sent?.placedOn).toEqual({ bylaws: sha });
});

test("its author suggests again, from the page, on the passage as it reads now", async ({ page }) => {
  await signIn(page, role("nonvoting"));
  await mockIdea(page, { was: "is one-fifth of its members", mine: true });
  await page.goto(`/#/birthday-party/idea/${IDEA}`);
  await expect(page.getByText("The passage was changed after this was written.")).toBeVisible();
  await expect(page.getByText("The text today")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Office binder");
  await expect(page.getByRole("button", { name: "File proposal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Suggest wording", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Suggest again on the current text" }).click();
  await expect(page.locator(".draft-row textarea").first()).toHaveValue(/one-third/);
});

test("the card in the text says the passage changed, with its date, and offers no filing", async ({ page }) => {
  await signIn(page, role("chair"));
  await mockIdea(page, { was: "is one-fifth of its members", canFile: true });
  await page.goto("/#/birthday-party/text/bylaws");
  const card = page.locator(".margin-card", { hasText: "Suggested wording" });
  await expect(card.getByText("The passage was changed after this was written.")).toBeVisible();
  await expect(card.locator("time")).toHaveText("20 Mar 2026");
  await card.locator(".note-head").click();
  await expect(card.getByRole("button", { name: "Mark resolved" })).toBeVisible();
  await expect(card.getByRole("link", { name: "File as a proposal" })).toHaveCount(0);
});

test("words typed after a lost reply are kept when the record is checked", async ({ page }) => {
  await signIn(page, role("member"));
  const replies: any[] = [];
  await mockIdea(page, { replies });
  await page.route("**/api/passage-ideas/*/reply", (route) => {
    const { replyId, body } = route.request().postDataJSON();
    replies.push({ replyId, author: "Jon Bell", body, at: "2027-01-01T00:00:00Z" });
    return route.abort(); // it landed; the answer never arrives
  });
  await page.goto(`/#/birthday-party/idea/${IDEA}`);
  const reply = page.getByRole("textbox", { name: "Reply" });
  await reply.fill("First words.");
  await page.getByRole("button", { name: "Post reply" }).click();
  await reply.fill("First words, and more.");
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByRole("region", { name: "Passage comment" })).toContainText("First words.");
  await expect(reply).toHaveValue("First words, and more.");
});

test("What changed lists each passage under its headings, and an unknown document is not named", async ({ page }) => {
  await signIn(page, role("member"));
  const { earlier } = await mockIdea(page, { was: "is one-fifth of its members" });
  const { sha } = await textOf(page);
  await page.route("**/api/document-changes?*", (route) => route.fulfill({ json: { sha, previousSha: EARLIER, previous: earlier } }));
  await page.goto("/#/birthday-party/changes/bylaws");
  await expect(page.getByRole("heading", { level: 1, name: /^What changed: / })).toBeVisible();
  await expect(page.locator("main del")).toHaveText(["one-fifth"]);
  await expect(page.locator("main ins")).toHaveText(["one-fourth"]);
  await expect(page.locator("main .context-head").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Dev Anand’s suggested wording" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Office binder");
  await page.goto("/#/birthday-party/changes/no-such-text");
  await expect(page.getByRole("heading", { name: "No such document" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("no-such-text");
});
