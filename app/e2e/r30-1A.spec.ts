import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, patch, signIn } from "./helpers";

// A published edition on screen (SPEC §18): links, contents, the full text one document at a time, and what a file of a closed year says first.
const RULES =
  "# Rules\n\n## 1. Living Here\n\n### 1.1 Quiet Hours\n\nQuiet hours start at ten.\nThey end at seven.\n\n• no drills\n• no drums\n";
const BYLAWS = "# Bylaws\n\n## Article I\n\nThe name is the Co-op.\n";
const item = (id: string, title: string, extra: object = {}) => ({
  id,
  number: Number(id),
  title,
  author: "A",
  status: "recommended",
  statusLabel: "Recommended",
  decisionId: `d${id}`,
  revision: 1,
  body: [],
  alternatives: [],
  statusHistory: [{ id: `d${id}`, status: "recommended", date: "2026-03-01", by: "Chair Person", tally: { yes: 7, no: 2, abstain: 0 } }],
  blanks: {},
  edits: {},
  passages: [],
  locations: ["Rules · 1. Living Here §1.1"],
  also: `Also changes this section: #${id === "2" ? "3" : "2"}.`,
  ...extra,
});
const EDITION = {
  v: 2,
  set: "birthday-party",
  slug: "2027-final",
  name: "Final report",
  designation: "final",
  date: "2027-01-05",
  publishedAt: "2027-01-05",
  publishedBy: "Chair",
  organization: "Organization",
  committee: "Committee",
  cycle: "2027",
  package: ["2", "3"],
  composite: { included: true, ids: ["2", "3"] },
  documents: [
    { id: "bylaws", title: "Bylaws", sha: "b" },
    { id: "rules", title: "Rules", sha: "r" },
  ],
  baseTexts: { b: BYLAWS, r: RULES },
  compositeTexts: { bylaws: BYLAWS, rules: RULES },
  compositeBadges: {
    rules: [
      { line: 6, ids: ["2"] },
      { line: 10, ids: ["3"] },
    ],
  },
  proposals: [item("2", "Start at ten"), item("3", "No drums")],
  interactions: ["#2 and #3: shared provisions (Rules · 1.1)"],
  declined: [
    {
      id: "5",
      title: "Start at nine",
      statusLabel: "Not recommended",
      date: "2026-03-01",
      manner: "without objection",
      reason: "#2 covers it.",
    },
  ],
};
async function open(page: Page, path = "/#/birthday-party/reports/2027-final") {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/editions/birthday-party/2027-final", (route) => route.fulfill({ json: EDITION }));
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Report 2027: Final report" })).toBeVisible();
}

test("every proposal an edition names links to its page", async ({ page }) => {
  await open(page);
  const to = (id: string) => `#/birthday-party/p/${id}`;
  await expect(page.getByRole("heading", { name: "1. #2 — Start at ten" }).getByRole("link", { name: "#2" })).toHaveAttribute(
    "href",
    to("2"),
  );
  const first = page.getByRole("article").first();
  await expect(first.getByText(/^Also changes this section:/).getByRole("link", { name: "#3" })).toHaveAttribute("href", to("3"));
  const declined = page.getByRole("listitem").filter({ hasText: "Start at nine" });
  await expect(declined).toHaveText("#5 — Start at nine · Not recommended · 1 Mar 2026 · without objection · Reason: #2 covers it.");
  await expect(declined.getByRole("link", { name: "#5" })).toHaveAttribute("href", to("5"));
  await expect(first).toContainText("1 Mar 2026 · recorded by Chair Person");
});

test("the contents of a report lead to an item and give it the focus", async ({ page }) => {
  await open(page);
  await page.getByText("Contents", { exact: true }).click();
  await page.getByRole("button", { name: "2. #3 — No drums" }).click();
  const heading = page.getByRole("heading", { name: "2. #3 — No drums" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test("the full text reads as paragraphs, one document at a time if asked, and so does its file", async ({ page }) => {
  await open(page);
  await page.getByText("Full text as amended", { exact: true }).click();
  await expect(page.getByRole("paragraph").filter({ hasText: "Quiet hours start at ten. They end at seven." })).toBeVisible();
  await expect(page.getByText("The name is the Co-op.")).toBeVisible();
  await page.getByRole("group", { name: "Document" }).getByText("Rules", { exact: true }).click();
  await expect(page.getByText("The name is the Co-op.")).toHaveCount(0);
  // The heading and its paragraph stand together: no empty lines between them.
  const [heading, words] = await Promise.all([
    page.getByRole("heading", { name: "1.1 Quiet Hours" }).boundingBox(),
    page.getByText("Quiet hours start at ten.").boundingBox(),
  ]);
  expect(words!.y - (heading!.y + heading!.height)).toBeLessThan(heading!.height);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Plain text", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("birthday-party-2027-final-composite-rules.txt");
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain("Quiet hours start at ten. They end at seven. (#2)\n\n• no drills\n• no drums (#3)\n");
  expect(text).not.toMatch(/Co-op|^Line \d/m);
  expect(text).not.toContain("does not say what was adopted");
});

test("a file made after the year closed starts by saying what the edition is", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.cycle = "2028";
  });
  await open(page);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Plain text", exact: true }).click(),
  ]);
  expect(await readFile(await download.path(), "utf8")).toMatch(
    /^This is an edition of the committee’s 2027 report\. It does not say what was adopted\.\n/,
  );
});
