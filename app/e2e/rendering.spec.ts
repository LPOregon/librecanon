import { expect, test } from "@playwright/test";
import { birthdayParty, patch, proposal } from "./helpers";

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
    await expect(attendance.getByText("Attendance requires X registered members.", { exact: true })).toBeVisible();
    await expect(attendance.locator(".blank.is-empty")).toHaveText("X");
    await expect(residency.getByText("Members must register forty-five days before the convention.", { exact: true })).toBeVisible();
    await expect(conflict.getByText(/^#{2,3} /)).toHaveCount(0);
    await expect(attendance.getByRole("link", { name: "#4.0", exact: true })).toHaveAttribute("href", "#/birthday-party/p/4.0");
    await expect(residency.getByRole("link", { name: "#4.2", exact: true })).toHaveAttribute("href", "#/birthday-party/p/4.2");
    await expect(page.getByRole("combobox", { name: "Attendance minimum", exact: true })).toHaveValue("");
    await page.getByRole("combobox", { name: "Attendance minimum", exact: true }).selectOption("12");
    await expect(attendance.getByText("Attendance requires 12 registered members.", { exact: true })).toBeVisible();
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
  await page.route("**/data/snapshot.json", async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    const p = json.sets[0].proposals.find((x: { id: string }) => x.id === "4.2");
    p.body[0].text += '\n\n<img src="x" onerror="window.__pwned=1">\n\n[evil](javascript:window.__pwned=1)';
    await route.fulfill({ response: res, json });
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByRole("heading", { level: 1, name: "Waiting period for voting members" })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  expect(await page.evaluate(() => ("__pwned" in window ? window.__pwned : undefined))).toBeUndefined();
  const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content"));
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("connect-src 'self';");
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
