// The Reports page against a record that is read over the API, as on a deployed instance (SPEC §8, §18).
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { readStoredZip } from "../test/read-zip";
import { birthdayParty, proposal, signIn } from "./helpers";

const fixture = () => readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");

/** Proposal 2 recommended, so the report holds one item. */
const pack = (json: any) => {
  const p = proposal(json, "2");
  Object.assign(p, {
    status: "recommended",
    locked: true,
    statusHistory: [
      {
        id: "1",
        status: "recommended",
        date: "2026-03-03",
        by: "Chair",
        tally: { yes: 9, no: 3, abstain: 1 },
        boundRev: p.revision,
        wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
      },
    ],
  });
};

/** The record served as the Worker serves it; `change` alters what the next reads answer, `down` makes them fail. */
async function live(page: Page) {
  const record = JSON.parse(fixture());
  pack(record);
  const state = { down: false, delay: 0 };
  await page.route("**/api/snapshot", async (route) => {
    if (state.down) return route.abort();
    if (state.delay) await new Promise((done) => setTimeout(done, state.delay));
    await route.fulfill({ json: record });
  });
  const change = (fn: (json: any) => void) => {
    fn(record);
    record.revision += 1;
  };
  return { state, change };
}

const zipButton = (page: Page) => page.getByRole("button", { name: "Download full record (.zip)" });
const reportOf = async (page: Page) => {
  const [download] = await Promise.all([page.waitForEvent("download"), zipButton(page).click()]);
  return readStoredZip(await readFile(await download.path()))["report.md"]!;
};

test.beforeEach(async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
});

test("a download is made from the record as it is at the press, and none when it cannot be read", async ({ page }) => {
  // The clock stands still, so the page's own reads every few seconds do not do the download's work for it.
  await page.clock.install();
  const { state, change } = await live(page);
  await page.goto("/#/birthday-party/reports");
  await expect(zipButton(page)).toBeVisible();
  change((json) => (proposal(json, "2").title = "Saved after the page was opened"));
  expect(await reportOf(page)).toContain("Saved after the page was opened");

  state.down = true;
  let downloads = 0;
  page.on("download", () => downloads++);
  await zipButton(page).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Couldn’t read the current record, so no file was made. Try again when you are connected.",
  );
  expect(downloads).toBe(0);
});

test("two presses while the record is being read make one file", async ({ page }) => {
  const { state } = await live(page);
  await page.goto("/#/birthday-party/reports");
  await expect(zipButton(page)).toBeVisible();
  state.delay = 500;
  let downloads = 0;
  page.on("download", () => downloads++);
  const first = page.waitForEvent("download");
  await zipButton(page).click();
  await expect(zipButton(page)).toHaveAttribute("aria-busy", "true");
  await zipButton(page).click();
  await first;
  await expect(zipButton(page)).toHaveAttribute("aria-busy", "false");
  expect(downloads).toBe(1);
});

test("a Reports page left open follows the record", async ({ page }) => {
  await page.clock.install();
  const { change } = await live(page);
  await page.goto("/#/birthday-party/reports");
  const article = page.locator("#report article");
  await expect(article).toHaveCount(1);
  change((json) => (proposal(json, "2").title = "Retitled while the page was open"));
  await page.clock.runFor(11_000);
  await expect(article.getByRole("heading", { name: /Retitled while the page was open/ })).toBeVisible();
});

test("the heading names the set, and a number in Where things stand is at least 24px each way", async ({ page }) => {
  const { change } = await live(page);
  change((json) => {
    proposal(json, "6").stateHistory = [{ id: "h", event: "held-over", by: "Chair", date: "2026-03-03", to: "2099-01-03" }];
  });
  await page.goto("/#/birthday-party/reports");
  const name = JSON.parse(fixture()).sets.find((s: any) => s.id === "birthday-party").config.name;
  await expect(page.getByRole("heading", { level: 1, name: `${name}: Reports` })).toBeVisible();
  const box = await page.getByRole("region", { name: "Where things stand" }).getByRole("link", { name: "#6" }).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);
});

test("the publish checklist and dialog say what the edition leaves out or prints as first written", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  const { change } = await live(page);
  change((json) => {
    json.minorityReport = { allowed: true, minSigners: 2 };
    proposal(json, "3").minorityReport = { for: "2", declaredAt: "2026-03-04T00:00:00Z", signers: [{ name: "Ada Signer" }] };
    const config = birthdayParty(json).config;
    delete config.minority_report;
    const why = config.template.find((t: any) => t.role === "rationale").heading;
    const p = proposal(json, "2");
    p.body = [...p.body.filter((x: any) => x.heading !== why), { heading: why, text: "The committee should choose." }];
    const wording = { boundRev: p.revision, edits: "current", blanks: p.blanks };
    p.considerationHistory = [
      { id: "g", action: "agree", boundRev: p.revision, wording, fromRev: 1, fromWording: wording, by: "Chair", date: "2026-03-03" },
    ];
    p.wordingRevision = p.revision;
  });
  await page.goto("/#/birthday-party/reports");
  const short = page.getByRole("region", { name: "Before you publish" }).getByRole("region", { name: "Minority reports short of signers" });
  await expect(short.getByRole("listitem")).toContainText("needs 1 more signer");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  await expect(dialog.getByText("Reasons written before the committee changed the wording:")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "#2", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Confirm publication" })).toBeEnabled();
});
