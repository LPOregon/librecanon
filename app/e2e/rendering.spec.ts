import { expect, test, type Locator, type Page } from "@playwright/test";
import { birthdayParty, patch, proposal } from "./helpers";

/** The paragraph's words without the chooser that stands at its blank. */
const sentence = (version: Locator) =>
  version.locator("p", { hasText: "Attendance requires" }).evaluate((p) => {
    const copy = p.cloneNode(true) as Element;
    copy.querySelectorAll(".blank-choice").forEach((el) => el.remove());
    return copy.textContent!.replace(/\s+/g, " ").trim();
  });

for (const view of ["Redline", "Changes only"]) {
  test(`${view}: conflict versions share semantic headings and blank rendering`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let baseWording = "";
    await patch(page, (json) => {
      const range = proposal(json, "4.0").edits.bylaws[0].slice(0, 2);
      baseWording = birthdayParty(json)
        .documents.find((d: { id: string }) => d.id === "bylaws")
        .base.text.split("\n")
        .slice(...range)
        .join(" ");
      proposal(json, "4.0").edits.bylaws = [
        [...range, ["## Attendance eligibility", "", "### Registered members", "Attendance requires [[X]] registered members."]],
      ];
      proposal(json, "4.0").blanks = { X: { label: "Attendance minimum", candidates: ["12"] } };
      proposal(json, "4.2").edits.bylaws = [
        [
          ...range,
          ["## Residency eligibility", "", "### Resident members", "Members must register forty-five days before the convention."],
        ],
      ];
    });
    await page.goto("/#/birthday-party/combine?sel=4.0,4.2");
    await page.getByText(view, { exact: true }).click();
    const conflict = page.locator(".doc .conflict");
    const attendance = conflict.locator(".version").filter({ has: page.getByRole("link", { name: "#4.0", exact: true }) });
    const residency = conflict.locator(".version").filter({ has: page.getByRole("link", { name: "#4.2", exact: true }) });
    await expect(
      attendance.getByRole("heading", { level: 2, name: /^Inserted: (Article [IVXLC]+ )?Attendance eligibility$/ }),
    ).toBeVisible();
    await expect(attendance.getByRole("heading", { level: 3, name: "Inserted: Registered members", exact: true })).toBeVisible();
    await expect(residency.getByRole("heading", { level: 2, name: /^Inserted: (Article [IVXLC]+ )?Residency eligibility$/ })).toBeVisible();
    await expect(residency.getByRole("heading", { level: 3, name: "Inserted: Resident members", exact: true })).toBeVisible();
    await expect.poll(() => sentence(attendance)).toBe("Attendance requires Attendance minimum registered members.");
    await expect(attendance.locator(".blank.is-empty")).toHaveText("Attendance minimum");
    await expect(residency.getByText("Members must register forty-five days before the convention.", { exact: true })).toBeVisible();
    await expect(conflict.getByText(/^#{2,3} /)).toHaveCount(0);
    await expect(attendance.getByRole("link", { name: "#4.0", exact: true })).toHaveAttribute("href", "#/birthday-party/p/4.0");
    await expect(residency.getByRole("link", { name: "#4.2", exact: true })).toHaveAttribute("href", "#/birthday-party/p/4.2");
    await expect(page.getByRole("combobox", { name: "Attendance minimum", exact: true })).toHaveValue("");
    await page.getByRole("combobox", { name: "Attendance minimum", exact: true }).selectOption("12");
    await expect.poll(() => sentence(attendance)).toBe("Attendance requires 12 registered members.");
    await expect(attendance.locator(".blank")).toHaveText("12");
    await page.getByRole("button", { name: "Present", exact: true }).click();
    await expect(conflict.getByRole("heading", { level: 2, name: /^Inserted: (Article [IVXLC]+ )?Attendance eligibility$/ })).toBeVisible();
    await expect(conflict.getByRole("heading", { level: 3, name: "Inserted: Resident members", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Stop presenting", exact: true }).click();
    await page.getByText("Clean", { exact: true }).click();
    // Clean shows the same conflict display as Redline, each version under its proposal.
    await expect(conflict.locator(".version")).toHaveCount(2);
    await expect(conflict).toContainText("Attendance eligibility");
    await page.getByText(view, { exact: true }).click();
    await conflict.getByRole("button", { name: "Show only #4.0", exact: true }).click();
    await expect(page).toHaveURL(/sel=4\.0&/);
    await expect(conflict).toHaveCount(0);
    await expect(
      page.locator(".doc").getByRole("heading", { level: 2, name: /^Inserted: (Article [IVXLC]+ )?Attendance eligibility$/ }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
}

// A proposal body carrying raw HTML and a dangerous-scheme link must render as
// inert text: no elements, no href, nothing executed (§10, §20).
test("untrusted markup renders as text", async ({ page }) => {
  await patch(page, (json) => {
    const p = json.sets[0].proposals.find((x: { id: string }) => x.id === "4.2");
    p.body[0].text += '\n\n<img src="x" onerror="window.__pwned=1">\n\n[evil](javascript:window.__pwned=1)';
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByRole("heading", { level: 1, name: "Waiting period for voting members" })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  expect(await page.evaluate(() => ("__pwned" in window ? window.__pwned : undefined))).toBeUndefined();
  const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"));
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("connect-src 'self';");
  expect(csp).toContain("base-uri 'none'");
  expect(csp).toContain("form-action 'self'");
  expect(csp).not.toContain("github");
  expect(csp).not.toContain("cloudflare");
});

test("unknown set shows the Nolan Chart", async ({ page }) => {
  await page.goto("/#/nope");
  await expect(page.getByRole("heading", { name: "You’re off the chart." })).toBeVisible();
  await expect(page.getByRole("img", { name: "The Nolan Chart, with a point outside it" })).toBeVisible();
  await expect(page.getByText(/after David Nolan \(1943–2010\)/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to the start" })).toBeVisible();
});

// A stored comment is what a member wrote before any check, or what a restored backup holds: it must not take the screen with it.
const storedComment = (page: Page, body: string) =>
  patch(page, (json) =>
    proposal(json, "7").comments.push({ id: 900, by: "Jon Bell", createdAt: "2027-01-02T00:00:00Z", quote: null, body }),
  );

test("a comment quoted 400 levels deep is drawn with its words, and the screen keeps working", async ({ page }) => {
  await storedComment(page, `${">".repeat(400)} still here`);
  await page.goto("/#/birthday-party/p/7");
  await expect(page.locator("#comment-900")).toContainText("still here");
  await page.getByRole("link", { name: "Proposals", exact: true }).click();
  await expect(page).toHaveURL(/#\/birthday-party$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("text that fails to draw shows as plain text, and the rest of the screen still draws", async ({ page }) => {
  // Stands in for any failure while Markdown.svelte builds its nodes: only the sixth-level heading it draws is refused.
  await page.addInitScript(() => {
    const refuse = (node: Node) => {
      if (node.nodeName === "H6") throw new Error("h6 refused");
    };
    const clone = Node.prototype.cloneNode;
    Node.prototype.cloneNode = function (deep?: boolean) {
      refuse(this);
      return clone.call(this, deep);
    };
    const copy = document.importNode.bind(document);
    document.importNode = <T extends Node>(node: T, deep?: boolean) => {
      refuse(node);
      return copy(node, deep);
    };
  });
  await storedComment(page, "###### deep words");
  await page.goto("/#/birthday-party/p/7");
  const comment = page.locator("#comment-900");
  await expect(comment).toContainText("###### deep words");
  await expect(comment).toContainText("Jon Bell");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a comment with more emphasis marks than the parser can take quickly shows as written, on its own lines", async ({ page }) => {
  await storedComment(page, `${"*a* ".repeat(501)}\nsecond line`);
  await page.goto("/#/birthday-party/p/7");
  const comment = page.locator("#comment-900");
  await expect(comment).toContainText("*a* *a*");
  expect(await comment.innerText()).toContain("\nsecond line");
});
