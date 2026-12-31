// A comment or suggested wording on its own page, and how a member's words are drawn (SPEC §9).
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

const IDEA = "33333333-3333-4333-8333-333333333333";
const NOW = "is one-fourth of its members";
const role = (as: string) => ({ roles: { "birthday-party": as } });

/** One note by Dev Anand on the quorum sentence: a comment with `question`, else suggested wording "one-third". */
async function mockIdea(
  page: Page,
  opts: { question?: string; mine?: boolean; canFile?: boolean; filedUnderFiler?: boolean; replies?: any[] },
) {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  const { sha, text }: { sha: string; text: string } = json.sets
    .find((s: any) => s.id === "birthday-party")
    .documents.find((d: any) => d.id === "bylaws").base;
  const at = text.split("\n").findIndex((l) => l.includes(NOW));
  const question = opts.question ?? "";
  const changes = question ? [] : [{ docId: "bylaws", baseSha: sha, text: text.replace(NOW, "is one-third of its members") }];
  const idea = {
    ideaId: IDEA,
    anchor: { docId: "bylaws", sha, start: at, end: at + 1 },
    title: question ? question.split("\n")[0]! : "A larger quorum",
    author: "Dev Anand",
    at: "2026-03-20T12:00:00Z",
    resolvedAt: null,
    filed: null,
  };
  await page.route("**/api/passage-ideas?*", (route) => {
    if (new URL(route.request().url()).searchParams.has("doc")) return route.fulfill({ json: { dataVersion: 1, ideas: [] } });
    const draft = { title: idea.title, changes, sections: [], alternatives: [], blanks: {} };
    return route.fulfill({
      json: {
        dataVersion: 1,
        revision: 1,
        wordingFrom: 1,
        lock: "draft",
        idea: { ...idea, question, excerpt: text.split("\n")[at]!, draft, revision: 1, resolvedBy: null, revisions: [] },
        replies: opts.replies ?? [],
        suggestions: [],
        canEdit: false,
        canDismiss: false,
        canSuggest: false,
        canResolve: true,
        canFile: !!opts.canFile,
        ...(opts.mine && { mine: true }),
        ...(opts.filedUnderFiler && { filedUnderFiler: true }),
      },
    });
  });
}

test("a comment's page says where it is, keeps its lines, links a proposal it names, and dates its replies", async ({ page }) => {
  await signIn(page, role("member"));
  await mockIdea(page, {
    question: "Is this enough?\nSee #7.",
    mine: true,
    replies: [{ replyId: "r1", author: "Jon Bell", body: "No.\nRaise it.", at: "2026-03-21T12:00:00Z" }],
  });
  await page.goto(`/#/birthday-party/idea/${IDEA}`);
  const thread = page.getByRole("region", { name: "Passage comment" });
  await expect(page.locator(".head")).toContainText(/Art\. [IVXL]+/);
  await expect(thread.locator("p br")).toHaveCount(2);
  await expect(thread.getByRole("link", { name: "#7" })).toHaveAttribute("href", "#/birthday-party/p/7");
  await expect(thread.locator("article.comment header time")).toHaveText("21 Mar 2026");
});

test("one's own unanswered comment is marked resolved, above its replies", async ({ page }) => {
  await signIn(page, role("member"));
  await mockIdea(page, { question: "Is this enough?", mine: true });
  await page.goto(`/#/birthday-party/idea/${IDEA}`);
  await expect(page.locator("article.comment").getByRole("button", { name: "Mark resolved" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Take back" })).toHaveCount(0);
});

test("filing somebody's suggestion starts from its title and says whose name it goes under", async ({ page }) => {
  await signIn(page, role("chair"));
  await mockIdea(page, { canFile: true, filedUnderFiler: true });
  await page.goto(`/#/birthday-party/idea/${IDEA}`);
  await page.getByRole("button", { name: "File proposal" }).click();
  const sheet = page.getByRole("dialog", { name: "File proposal" });
  await expect(sheet.getByLabel("Title")).toHaveValue("A larger quorum");
  await expect(sheet).toContainText("It is filed under your name, with “Suggested by Dev Anand”.");
});
