import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockRoster, mockWrites, patch, proposal, selectSentence, signIn } from "./helpers";

// Slice 2 of two-verbs, commenting (SPEC §9): comment where you read, and name someone with `@`.
const MEMBER = { name: "Jon Bell", roles: { "birthday-party": "member" } };
const PEOPLE = [
  { id: 1, name: "Jeanne Sato", role: "chair" },
  { id: 2, name: "Wren Ashby", role: "member" },
  { id: 3, name: "Jon Bell", role: "member" },
  { id: 4, name: "Nat Alternate", role: "nonvoting" },
];

const box = (page: Page) => page.getByLabel("Add a comment");
const offer = (page: Page) => page.getByRole("group", { name: "Name someone" });
const toProposal = async (page: Page) => {
  await page.goto("/#/birthday-party/p/7");
  await expect(box(page)).toBeVisible();
};

test("@ and the start of a name offers it, and picking it writes the whole name", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  const sent = await mockWrites(page);
  await toProposal(page);
  await expect(
    page.getByText(
      "Only people on this site’s sign-in list can read this, with your name, while this site is private. You can withdraw it, but it stays readable.",
    ),
  ).toBeVisible();
  await box(page).pressSequentially("Ask @Wr");
  await offer(page).getByRole("button", { name: "Mention Wren Ashby" }).click();
  await expect(box(page)).toHaveValue("Ask @Wren Ashby ");
  await expect(box(page)).toBeFocused();
  await expect(offer(page)).toHaveCount(0);
  await box(page).pressSequentially("about this.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ number: 15, body: "Ask @Wren Ashby about this." });
  await expect(page.getByText("Wren Ashby will find this under Waiting for you the next time they open the document.")).toBeVisible();
});

test("a name is picked with the keyboard alone, and Escape puts the offer away", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toProposal(page);
  await box(page).pressSequentially("@Wr");
  await expect(offer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
  await expect(box(page)).toHaveValue("@Wr");
  await box(page).fill("");
  await box(page).pressSequentially("@Wr");
  await expect(offer(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(box(page)).toHaveValue("@Wren Ashby ");
});

test("the chair is offered by role, and nobody is offered their own name", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toProposal(page);
  await box(page).pressSequentially("@");
  await expect(offer(page).getByRole("button")).toHaveText(["@chair", "@Jeanne Sato", "@Wren Ashby", "@Nat Alternate"]);
});

test("a redacted instance offers no name on a public comment, only the chair", async ({ page }) => {
  await patch(page, (json) => {
    json.visibility = "redacted";
  });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toProposal(page);
  await box(page).pressSequentially("@");
  await expect(offer(page).getByRole("button")).toHaveText(["@chair"]);
  await box(page).pressSequentially("Wr");
  await expect(offer(page)).toHaveCount(0);
});

test("the offer fits a 360 px screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toProposal(page);
  await box(page).pressSequentially("@");
  await expect(offer(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

const QUORUM = "A quorum of the Executive Committee is one-fourth of its members.";
const textBox = (page: Page) => page.getByRole("region", { name: "Your comment" });
const words = (page: Page) => textBox(page).getByRole("textbox", { name: "Comment" });
const note = (page: Page, id: string) => page.locator(`.notes .margin-card[data-proposal-id="${id}"]`).first();
const toText = async (page: Page) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
};

/** The committee-only ideas read, answered from what the page has posted. `record` answers the read of one idea. */
async function mockIdeas(page: Page, me: string, extra: Record<string, unknown> = {}) {
  const ideas: any[] = [];
  await page.route("**/api/passage-ideas?*", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const id = asked.get("idea");
    // A proposal's own committee discussion is a record, never a list.
    if (asked.has("number"))
      return route.fulfill({
        json: { dataVersion: 1, idea: null, revision: 1, wordingFrom: 1, lock: "draft", proposer: "other", replies: [], suggestions: [] },
      });
    if (!id) return route.fulfill({ json: { dataVersion: 1, ideas } });
    const idea = ideas.find((i) => i.ideaId === id);
    if (!idea) return route.fulfill({ status: 404, json: { error: "not-found" } });
    return route.fulfill({
      json: {
        dataVersion: 1,
        idea: { ...idea, draft: { changes: [], sections: [] } },
        replies: [],
        suggestions: [],
        canResolve: idea.author === me,
        ...(idea.author === me && { mine: true }),
        ...extra,
      },
    });
  });
  const keep = (body: any) => {
    const idea = {
      ideaId: body.ideaId,
      anchor: body.anchor,
      title: body.title,
      question: body.question,
      ...(body.quote && { quote: body.quote }),
      author: me,
      filed: null,
      resolvedAt: null,
    };
    const at = ideas.findIndex((i) => i.ideaId === body.ideaId);
    if (at < 0) ideas.push(idea);
    else ideas[at] = idea;
  };
  return { ideas, keep };
}
/** Answers POST /api/passage-ideas: each entry is a status, or "lost" for a landed post whose answer never arrives, "never" for one that did not land,
 * "conflict" for an id already on the record with other words, "copy" for one a copied tab put there with the same words a moment before. */
async function answerPosts(page: Page, keep: (body: any) => void, answers: Array<201 | 401 | "lost" | "never" | "conflict" | "copy"> = []) {
  const sent: any[] = [];
  await page.route("**/api/passage-ideas", (route) => {
    const body = route.request().postDataJSON();
    const first = !sent.some((s) => s.ideaId === body.ideaId);
    const how = answers[sent.length] ?? 201;
    sent.push(body);
    if (how === "never") return route.abort();
    if (how === "conflict" || how === "copy") {
      keep(how === "copy" ? body : { ...body, title: "Earlier words.", question: "Earlier words." });
      return route.fulfill({ status: 409, json: { error: "conflict" } });
    }
    if (how === 401) return route.fulfill({ status: 401, json: { error: "signed-out" } });
    if (first || how === 201) if (!sent.slice(0, -1).some((s, i) => s.ideaId === body.ideaId && answers[i] === "lost")) keep(body);
    return how === "lost" ? route.abort() : route.fulfill({ status: 201, json: { ok: true, ideaId: body.ideaId, revision: 1 } });
  });
  return sent;
}
const askQuorum = async (page: Page) => {
  await selectSentence(page, QUORUM);
  await page.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true }).click();
  await expect(words(page)).toBeFocused();
};

test("a comment on adopted words is written under them, posted once, and stays on the page as a card", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep);
  await toText(page);
  await askQuorum(page);
  await expect(textBox(page)).toContainText(
    "Only people on the committee will see this, with your name. You can take it back, but it stays readable.",
  );
  await expect(textBox(page).locator("blockquote")).toHaveText(QUORUM);
  await expect(textBox(page).getByRole("button", { name: "Post" })).toBeDisabled();
  await words(page).pressSequentially("Is this enough, @Wren Ashby?\nWe rarely have it.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(page.getByText("Wren Ashby will find this under Waiting for you the next time they open the document.")).toBeVisible();
  await expect(textBox(page)).toHaveCount(0);
  const card = page.locator(".margin-card", { hasText: "Is this enough, @Wren Ashby?" });
  await expect(card).toContainText("Only people on the committee");
  await expect(card).toContainText("We rarely have it.");
  await expect(card.locator(".note-head")).toBeFocused();
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    title: "Is this enough, @Wren Ashby?",
    question: "Is this enough, @Wren Ashby?\nWe rarely have it.",
    quote: QUORUM,
  });
});

test("a reload keeps the comment and its id", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["never"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Keep me.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page).getByText("could not be confirmed")).toBeVisible();
  await page.reload();
  await expect(words(page)).toHaveValue("Keep me.");
  await expect(words(page)).toHaveAttribute("readonly", "");
  await expect(textBox(page)).toContainText("Post again: it cannot be saved twice.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toHaveCount(0);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test("another account on the same tab does not get the words", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockIdeas(page, "Jon Bell");
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Mine alone.");
  await signIn(page, { name: "Someone Else", email: "else@example.org", roles: MEMBER.roles });
  await page.reload();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.getByText(/Click or tap a paragraph to/)).toBeVisible(); // drawn once the second account's role is known
  await expect(textBox(page)).toHaveCount(0);
});

test("a post that landed with its answer lost is found by checking the record, and is not posted again", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["lost"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Did it land?");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await textBox(page).getByRole("button", { name: "Check the record" }).click();
  await expect(textBox(page)).toHaveCount(0);
  await expect(page.locator(".margin-card", { hasText: "Did it land?" })).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("a post that did not land can be changed and posted after the check", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["never"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("First try.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await textBox(page).getByRole("button", { name: "Check the record" }).click();
  await expect(words(page)).not.toHaveAttribute("readonly", "");
  await words(page).fill("Second try.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toHaveCount(0);
  expect(sent.map((s) => s.question)).toEqual(["First try.", "Second try."]);
});

test("a session that ran out keeps the words and turns Post off", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, [401]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Still here.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page).getByText("You are signed out.")).toBeVisible();
  await expect(words(page)).toHaveValue("Still here.");
  await expect(textBox(page).getByRole("button", { name: "Post" })).toBeDisabled();
  expect(sent).toHaveLength(1);
});

test("a second Comment does not take the place of words already typed; the section button and Discard work from the keyboard", async ({
  page,
}) => {
  await signIn(page, MEMBER);
  await mockIdeas(page, "Jon Bell");
  await toText(page);
  await page.getByRole("button", { name: "More about Article I – Name" }).press("Enter");
  await page.locator(":popover-open").getByRole("button", { name: "Comment on this article" }).press("Enter");
  await expect(words(page)).toBeFocused();
  await page.keyboard.type("On the name.");
  await selectSentence(page, QUORUM);
  await page.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByText("Post or discard your comment first.")).toBeVisible();
  await expect(words(page)).toHaveValue("On the name.");
  await textBox(page).getByRole("button", { name: "Discard" }).press("Enter");
  await expect(textBox(page)).toHaveCount(0);
});

test.describe("with a finger", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 360, height: 740 } });
  test("a tapped paragraph offers Comment, and the box fits the screen", async ({ page }) => {
    await signIn(page, MEMBER);
    const { keep } = await mockIdeas(page, "Jon Bell");
    const sent = await answerPosts(page, keep);
    await toText(page);
    // At its first words: the centre can fall on another proposal's inserted words, depending on where the lines wrap.
    await page.locator(".doc p[data-para]", { hasText: QUORUM }).tap({ position: { x: 10, y: 10 } });
    await page.locator(".para-tools.is-open").getByRole("button", { name: "Comment" }).tap();
    await expect(words(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await words(page).fill("From a phone.");
    await textBox(page).getByRole("button", { name: "Post" }).tap();
    await expect(page.locator(".margin-card", { hasText: "From a phone." })).toBeVisible();
    expect(sent).toHaveLength(1);
  });
});

test("the author resolves an unanswered comment from its card", async ({ page }) => {
  await signIn(page, MEMBER);
  const { ideas, keep } = await mockIdeas(page, "Jon Bell");
  await answerPosts(page, keep);
  await page.route("**/api/passage-ideas/*/resolve", (route) => {
    ideas[0].resolvedAt = "2027-01-01T00:00:00Z";
    return route.fulfill({ status: 201, json: { ok: true } });
  });
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Settled?");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  const card = page.locator(".margin-card", { hasText: "Settled?" });
  await card.getByRole("button", { name: "Mark resolved" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show resolved" })).toBeVisible();
});

test("commented words are marked, and a click on them opens the comment", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  await answerPosts(page, keep);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("About these words.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  const head = page.locator(".margin-card", { hasText: "About these words." }).locator(".note-head");
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await head.click();
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("commented")?.size ?? 0)).toBe(1);
  await page.locator(".doc .line", { hasText: QUORUM }).click();
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveCount(0);
});

test("a comment on a proposal is written in its note, and the same draft is on its page", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await toText(page);
  const n = note(page, "7");
  await n.locator(".note-head").click();
  await n.getByRole("button", { name: "Comment on #7" }).click();
  await expect(n.getByLabel("Add a comment")).toBeFocused();
  await expect(n).toContainText(
    "Only people on this site’s sign-in list can read this, with your name, while this site is private. You can withdraw it, but it stays readable.",
  );
  await n.getByLabel("Add a comment").fill("From the text.");
  await page.reload();
  await n.locator(".note-head").click();
  await n.getByRole("button", { name: "Comment on #7" }).click();
  await expect(n.getByLabel("Add a comment")).toHaveValue("From the text.");
  await page.goto("/#/birthday-party/p/7");
  await expect(box(page)).toHaveValue("From the text.");
  await page.goBack();
  await n.locator(".note-head").click();
  await n.getByRole("button", { name: "Comment on #7" }).click();
  await n.getByRole("button", { name: "Post comment" }).click();
  await expect(n.getByLabel("Add a comment")).toHaveValue("");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toEqual({ set: "birthday-party", number: 15, body: "From the text.", expectedVisibility: expect.any(String) });
});

test("Comment on changed words quotes them in the note, and the words are marked once posted", async ({ page }) => {
  let posted: any;
  await signIn(page, MEMBER);
  await patch(page, (json) => {
    if (posted)
      proposal(json, "7").comments.push({
        id: 900,
        by: "Jon Bell",
        createdAt: "2027-01-02T00:00:00Z",
        quote: posted.quote,
        body: posted.body,
      });
  });
  await page.route("**/api/comment", (route) => {
    posted = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { ok: true, id: 900, dataVersion: 2 } });
  });
  await toText(page);
  await page.evaluate(() => {
    const el = document.querySelector('.doc ins[data-owners="7"]')!;
    const r = document.createRange();
    r.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
  });
  await page.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true }).click();
  const n = note(page, "7");
  await expect(n.getByLabel("Add a comment")).toBeFocused();
  await n.getByLabel("Add a comment").fill("Why these?");
  await n.getByRole("button", { name: "Post comment" }).click();
  await expect(n.locator('[data-comment="900"]')).toContainText("Why these?");
  expect(posted.quote).toBeTruthy();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("commented")?.size ?? 0)).toBeGreaterThan(0);
  await n.getByRole("button", { name: "Withdraw comment", exact: true }).last().click();
  await expect(n.getByText("Withdraw this comment? It stays in the record")).toBeVisible();
  const withdrawn = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("withdraw"));
  await n.getByRole("button", { name: "Yes, withdraw it" }).click();
  expect(JSON.stringify((await withdrawn).postDataJSON())).toContain("900");
});

/** Holds the next posts until the returned function is called. */
async function holdPosts(page: Page) {
  let go = () => {};
  const gate = new Promise<void>((done) => (go = done));
  await page.route("**/api/passage-ideas", async (route) => {
    await gate;
    await route.fallback();
  });
  return go;
}
/** Selects the first `chars` characters (all without it) of what #7 inserts, and presses Comment. */
async function commentOnInsert(page: Page, chars?: number) {
  await page.evaluate((n) => {
    const el = document.querySelector('.doc ins[data-owners="7"]')!;
    const r = document.createRange();
    r.selectNodeContents(el);
    if (n) {
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
      r.setStart(text, 0);
      r.setEnd(text, n);
    }
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
  }, chars);
  await page.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true }).click();
}

test("while a post is on its way its words are fixed, and leaving and returning does not call it unconfirmed", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep);
  const go = await holdPosts(page);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("In flight.");
  const wide = (await textBox(page).boundingBox())!.width;
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(words(page)).toHaveAttribute("readonly", "");
  await page.evaluate(() => (location.hash = "#/birthday-party/p/7"));
  await expect(box(page)).toBeVisible();
  await page.goBack();
  await expect(words(page)).toHaveValue("In flight.");
  await expect(textBox(page).getByRole("button", { name: "Discard" })).toBeDisabled();
  await expect(textBox(page)).not.toContainText("Not confirmed");
  go();
  await expect(textBox(page)).toHaveCount(0);
  await expect(page.getByText("Comment posted.")).toBeVisible();
  const posted = page.locator(".margin-card", { hasText: "In flight." });
  await expect(posted).toBeVisible();
  expect((await posted.boundingBox())!.width).toBeLessThanOrEqual(wide + 1);
  expect(sent).toHaveLength(1);
});

test("a post answered while on another screen is said on returning", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  await answerPosts(page, keep);
  const go = await holdPosts(page);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Said later.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await page.evaluate(() => (location.hash = "#/birthday-party/p/7"));
  await expect(box(page)).toBeVisible();
  const answered = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/passage-ideas"));
  go();
  await answered;
  await page.goBack();
  await expect(page.getByText("Comment posted.")).toBeVisible();
  await expect(textBox(page)).toHaveCount(0);
  await expect(page.locator(".margin-card", { hasText: "Said later." })).toBeVisible();
});

test("a lost answer is not settled by other words under the same id", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["conflict", "lost"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Later words.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await textBox(page).getByRole("button", { name: "Check the record" }).click();
  await expect(textBox(page)).toContainText("An earlier version of this comment is already on the record.");
  await expect(words(page)).toHaveValue("Later words.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toHaveCount(0);
  expect(sent).toHaveLength(3);
  expect(sent[2].ideaId).not.toBe(sent[0].ideaId);
});

test("Discard after a lost answer finds the comment on the record and says so", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["lost"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Already there.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page).getByText("could not be confirmed")).toBeVisible();
  // After a reload nothing but the box remembers the send.
  await page.reload();
  await expect(words(page)).toHaveValue("Already there.");
  await textBox(page).getByRole("button", { name: "Discard" }).click();
  await expect(page.getByText("Your comment was already posted. It is on the record.")).toBeVisible();
  await expect(textBox(page)).toHaveCount(0);
  await expect(page.locator(".margin-card", { hasText: "Already there." })).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("words whose id is on the record with other words become a comment of their own", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["conflict", "conflict"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Later words.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toContainText("An earlier version of this comment is already on the record.");
  await expect(words(page)).toBeFocused();
  await expect(words(page)).not.toHaveAttribute("readonly", "");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toHaveCount(0);
  expect(sent.map((s) => s.question)).toEqual(["Later words.", "Later words.", "Later words."]);
  // Asked once more under the same id before the words get their own.
  expect(sent[1].ideaId).toBe(sent[0].ideaId);
  expect(sent[2].ideaId).not.toBe(sent[0].ideaId);
});

test("a changed text stops words not sent yet, but not a post that may have landed", async ({ page }) => {
  let moved = false;
  await patch(page, (json) => {
    if (moved) for (const d of birthdayParty(json).documents) d.base.sha = "f".repeat(64);
  });
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  await answerPosts(page, keep, ["lost"]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Before the change.");
  moved = true;
  await page.reload();
  await expect(textBox(page)).toContainText("The text has changed since you started");
  await expect(words(page)).toHaveValue("Before the change.");
  await expect(textBox(page).getByRole("button", { name: "Post" })).toBeDisabled();
  moved = false;
  await page.reload();
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page).getByText("could not be confirmed")).toBeVisible();
  moved = true;
  await page.reload();
  await expect(textBox(page)).toContainText("Not confirmed. Post again");
  await expect(textBox(page)).not.toContainText("The text has changed");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toHaveCount(0);
});

test("a proposal comment keeps the words it is about through a reload, a lost answer and a second Comment", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent: any[] = [];
  await page.route("**/api/comment", (route) => {
    sent.push(route.request().postDataJSON());
    return sent.length === 1 ? route.abort() : route.fulfill({ status: 201, json: { ok: true, id: 901, dataVersion: 2 } });
  });
  await toText(page);
  await commentOnInsert(page);
  const n = note(page, "7");
  await expect(n.getByLabel("Add a comment")).toBeFocused();
  await n.getByLabel("Add a comment").fill("About all of it.");
  await page.reload();
  await n.locator(".note-head").click();
  await n.getByRole("button", { name: "Comment on #7" }).click();
  await expect(n.locator("blockquote")).toBeVisible();
  await expect(n.getByLabel("Add a comment")).toHaveValue("About all of it.");
  await commentOnInsert(page, 3);
  await expect(page.getByText("Your comment on #7 is not posted yet. Finish it first.")).toBeVisible();
  await n.getByRole("button", { name: "Post comment" }).click();
  await n.getByRole("button", { name: "Check the record" }).click();
  await n.getByRole("button", { name: "Post comment" }).click();
  await expect(n.getByLabel("Add a comment")).toHaveValue("");
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[0].quote.length).toBeGreaterThan(3);
});

test("a click on a proposal comment's marked words opens its note", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "7").comments.push({
      id: 902,
      by: "Wren Ashby",
      createdAt: "2027-01-02T00:00:00Z",
      quote: marked,
      body: "These words.",
    });
  });
  let marked = "";
  await signIn(page, MEMBER);
  await toText(page);
  marked = (await page.locator('.doc ins[data-owners="7"]').first().innerText()).trim();
  await page.reload();
  await expect.poll(() => page.evaluate(() => CSS.highlights.get("commented")?.size ?? 0)).toBeGreaterThan(0);
  await page.locator('.doc ins[data-owners="7"]').first().click();
  await expect(note(page, "7").locator('[data-comment="902"]')).toContainText("These words.");
});

test("only one button is gold when a note and the text both hold words", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await mockIdeas(page, "Jon Bell");
  await toText(page);
  const n = note(page, "7");
  await n.locator(".note-head").click();
  await n.getByRole("button", { name: "Comment on #7" }).click();
  await box(page).fill("I can live with this.");
  const gold = page.locator(".btn.is-primary").filter({ visible: true });
  await expect(gold).toHaveText("Post comment");
  await askQuorum(page);
  await words(page).fill("Is this enough?");
  await expect(gold).toHaveText("Post");
});

test("the same words posted from a copy of the tab at the same moment are one comment", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  const sent = await answerPosts(page, keep, ["copy", 201]);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("Is this enough?");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(textBox(page)).toHaveCount(0);
  await expect(page.getByText("Comment posted.")).toBeVisible();
  expect(new Set(sent.map((s) => s.ideaId)).size).toBe(1);
});

test("quoting words from another screen keeps the comment typed before a reload", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockRoster(page, PEOPLE);
  await toProposal(page);
  await box(page).fill("Typed before the reload.");
  await page.goto("/#/birthday-party/combine?sel=7");
  await page.reload();
  await expect(page.locator('[data-owners="7"] ins').first()).toBeVisible();
  await page
    .locator('[data-owners="7"] ins')
    .first()
    .evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
  await page.locator(".selection-menu").getByRole("button", { name: "Comment", exact: true }).click();
  await expect(box(page)).toHaveValue(/^Typed before the reload\.\n\n> \S/);
});

test("reading the list again does not read an open comment's thread again", async ({ page }) => {
  await signIn(page, MEMBER);
  const { keep } = await mockIdeas(page, "Jon Bell");
  await answerPosts(page, keep);
  await toText(page);
  await askQuorum(page);
  await words(page).fill("First.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  const first = page.locator(".margin-card", { hasText: "First." });
  await expect(first.getByRole("button", { name: "Mark resolved" })).toBeVisible();
  const reads: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/passage-ideas?")) reads.push(new URL(r.url()).searchParams.get("idea") ?? "list");
  });
  await askQuorum(page);
  await words(page).fill("Second.");
  await textBox(page).getByRole("button", { name: "Post" }).click();
  await expect(page.locator(".margin-card", { hasText: "Second." }).getByRole("button", { name: "Mark resolved" })).toBeVisible();
  expect(reads).toContain("list");
  // The list and the second comment's own thread, not the first's.
  expect(reads.filter((r) => r !== "list")).toHaveLength(1);
});
