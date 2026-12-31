// Restoring a backup (SPEC §7): what the file holds, who gains rights by it, and stopping. The Worker's side is worker/backupStage.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { BACKUP_FORMAT, BACKUP_TABLES } from "../core/backupFile";
import { BACKUP_FORMAT_V } from "../core/snapshot";
import { signIn } from "./helpers";

const file = {
  format: BACKUP_FORMAT,
  v: BACKUP_FORMAT_V,
  exportedAt: "2026-12-05T12:00:00Z",
  instanceSettings: { visibility: "private", data_version: 0 },
  ...Object.fromEntries(BACKUP_TABLES.map((table) => [table, []])),
  proposals: [{ number: 1 }, { number: 2 }],
  members: [{}],
};
const GAINS = ["Admin: Sam Whitlock", "Chair of The Birthday Party: Theo Brandt"];

/** The steps of a restore; `finish` and `validate` answer as told. */
async function steps(page: Page, answer: { finish?: (body: Record<string, unknown>) => object | null; validating?: boolean } = {}) {
  const sent: { step: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/admin/restore/*", async (route) => {
    const step = new URL(route.request().url()).pathname.split("/").at(-1)!;
    const body = route.request().postDataJSON();
    sent.push({ step, body });
    if (step === "start") return route.fulfill({ json: { session: body.requestId, nextSeq: 0 } });
    if (step === "chunk") return route.fulfill({ json: { nextSeq: body.seq + 1 } });
    if (step === "validate") return route.fulfill({ json: { done: !answer.validating } });
    const refused = step === "finish" ? answer.finish?.(body) : null;
    return refused ? route.fulfill({ status: 409, json: refused }) : route.fulfill({ status: 201, json: { ok: true } });
  });
  return { sent, of: (step: string) => sent.filter((s) => s.step === step).map((s) => s.body) };
}

async function choose(page: Page) {
  await signIn(page, { name: "Ruth Root", admin: true, roles: {} });
  await page.goto("/#/birthday-party/admin");
  await page
    .getByLabel("Restore from a backup")
    .setInputFiles({ name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.getByText(/^Backup of 5 Dec 2026, .+: 2 proposals, 1 person, 0 editions\.$/)).toBeVisible();
}
const start = async (page: Page) => {
  await page.getByLabel(/including who is an admin/).check();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
};

test("a restore says what the file holds before the tick and what was restored after it", async ({ page }) => {
  await steps(page);
  await choose(page);
  await start(page);
  await expect(page.getByRole("status")).toContainText(/Restored\. Backup of 5 Dec 2026, .+: 2 proposals, 1 person, 0 editions\./);
});

test("people who would gain rights are listed, and nothing is restored until the admin says so", async ({ page }) => {
  const server = await steps(page, { finish: (body) => (body["confirmRights"] ? null : { error: "confirm-required", problems: GAINS }) });
  await choose(page);
  await start(page);
  const dialog = page.getByRole("dialog", { name: "Who gains rights" });
  await expect(dialog.getByRole("listitem")).toHaveText(GAINS);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alert")).toContainText("Nothing was restored.");
  await expect.poll(() => server.of("cancel").length).toBe(1);
  expect(server.of("finish")).toHaveLength(1);
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await dialog.getByRole("button", { name: "Restore and give these rights" }).click();
  await expect(page.getByRole("status")).toContainText("Restored.");
  expect(server.of("finish").at(-1)).toMatchObject({ confirmRights: expect.stringMatching(/^[0-9a-f]{64}$/) });
});

test("a restore can be cancelled while it is being checked", async ({ page }) => {
  const server = await steps(page, { validating: true });
  await choose(page);
  await start(page);
  await expect.poll(() => server.of("validate").length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("The restore was cancelled. Nothing was restored.");
  await expect.poll(() => server.of("cancel").length).toBe(1);
  expect(server.of("finish")).toHaveLength(0);
  await expect(page.getByRole("heading", { name: "Backup", exact: true })).toBeFocused();
});
