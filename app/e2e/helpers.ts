// Shared e2e helpers: a signed-in session and a recording Worker, both mocked at the network. The app is served by `vite preview`
// (no Worker), so `/api/snapshot` and `/api/version` fall back to the static fixture and every write is answered here. Selectors stay
// role/text-based so these specs survive a framework change. The real Worker + D1 is covered by backend.spec.ts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, type Route } from "@playwright/test";

export async function chooseSection(scope: Locator, label: string) {
  await scope.getByRole("button", { name: /^Section / }).click();
  const picker = scope.page().getByRole("dialog", { name: "Section", exact: true });
  await picker.getByRole("searchbox", { name: "Find a section" }).fill(label);
  await picker.getByRole("button", { name: label, exact: true }).click();
}

export type Sent = { url: string; path: string; method: string; body: Record<string, any> };

type Who = { name?: string; admin?: boolean; roles?: Record<string, string>; founding?: string; email?: string };

/** Pages with somebody signed in: a selection made before the app knows them is a visitor's, and offers nothing. */
const signedIn = new WeakSet<Page>();
/** Sign in as someone (Access + the roster, mocked). Call before `page.goto`: the session loads when the app starts. */
export async function signIn(page: Page, who: Who = {}) {
  signedIn.add(page);
  const { name = "E2E Member", admin = false, roles = { "birthday-party": "chair" }, founding, email = "e2e@example.org" } = who;
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email } }));
  // The real Worker always names an owner for drafts to be keyed by (read.ts); `ownerOf` stands in for it.
  await page.route("**/api/session", (route) =>
    route.fulfill({
      json: {
        name,
        admin,
        roles,
        ...(founding !== undefined && { founding }),
        activityOwner: ownerOf(email),
      },
    }),
  );
  await mockRoster(page, []); // Admin reads the roster; a spec that cares registers its own after this (the later route wins)
  // The Text reads which proposals have suggested wording: none unless a spec serves some.
  await page.route("**/api/passage-ideas/activity?*", (route) => route.fulfill({ json: { items: [], ownComments: [] } }));
  // Adopted-text comments: none unless a spec serves some (a page route wins over this context one, whichever came first).
  // A spec may pass the context itself, for two tabs.
  await ("context" in page ? page.context() : (page as Page)).route(
    (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
    (route) => route.fulfill({ json: { dataVersion: 0, ideas: [] } }),
  );
  // Admin reads the machine-review settings: none unless a spec serves them (the static preview has no Worker).
  await page.route("**/api/admin/review", (route) => route.fulfill({ status: 404, json: { error: "not-found" } }));
}

/** The owner the Worker names for an address: drafts and marks are kept under it. */
export const ownerOf = (email: string) => createHash("sha256").update(email.toLowerCase()).digest("hex");

/** Signed in at Access but not on the list: `/api/session` says 403, naming only the caller's own storage owner. */
export async function signInUnlisted(page: Page, email = "stranger@example.org") {
  await page.route("**/api/whoami", (route) => route.fulfill({ json: { email } }));
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: 403, json: { error: "not-on-list", activityOwner: ownerOf(email) } }),
  );
}

/**
 * Answer every write the app makes and record it. `answers` overrides a path (a string or a RegExp) with a status and a body, once or always.
 * The default is the Worker's success shape, `201 { ok, id, number, revision, dataVersion }`.
 */
export async function mockWrites(
  page: Page,
  answers: Array<{ path: string | RegExp; status?: number; json?: unknown; times?: number }> = [],
) {
  const sent: Sent[] = [];
  const left = answers.map((a) => ({ ...a, left: a.times ?? Infinity }));
  await page.route("**/api/**", async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() !== "POST") return route.fallback();
    sent.push({ url: req.url(), path, method: req.method(), body: req.postDataJSON() ?? {} });
    const hit = left.find((a) => a.left > 0 && (typeof a.path === "string" ? a.path === path : a.path.test(path)));
    if (hit) {
      hit.left -= 1;
      return route.fulfill({ status: hit.status ?? 201, json: hit.json ?? { ok: true } });
    }
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  return sent;
}

/** Answer `GET /api/members?set=…` (the roster read) with these people; writes fall through to `mockWrites`. */
export async function mockRoster(
  page: Page,
  people: Array<{ id: number; name: string; role: string | null; admin?: boolean; founding?: boolean }>,
) {
  await page.route(/\/api\/members(\?|$)/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { people: people.map((p) => ({ admin: false, ...p })) } })
      : route.fallback(),
  );
}

/** Rewrite the snapshot in flight; `fn` receives the whole parsed snapshot. */
export async function patch(page: Page, fn: (json: any) => void) {
  await page.route("**/data/snapshot.json", async (route) => {
    try {
      // Never a 304: the patch may differ from the copy the page holds, so each read is patched afresh.
      const headers = { ...route.request().headers() };
      delete headers["if-none-match"];
      const res = await route.fetch({ headers });
      const json = await res.json();
      fn(json);
      await route.fulfill({ response: res, json });
    } catch {
      // The page closed while this read was in flight (a refresh after the last step of a test): nothing is waiting for it.
    }
  });
}
export const birthdayParty = (json: any) => json.sets.find((s: { id: string }) => s.id === "birthday-party");
export const proposal = (json: any, id: string) => birthdayParty(json).proposals.find((p: { id: string }) => p.id === id);

/** Make the next `times` snapshot reads fail (a network error), then let them through. Arm it after the page has loaded. */
export async function failSnapshot(page: Page, times = 1) {
  let left = times;
  await page.route("**/api/snapshot", (route) => (left-- > 0 ? route.abort() : route.fallback()));
}

/** Select one rendered sentence (a `.line` span) as a reader would, and let the selection menu see it. Sentences flow inside a paragraph, so a click position is not stable. */
export async function selectSentence(page: Page, text: string) {
  // Present mode has no account menu: a test that goes there waits for it before it does.
  if (signedIn.has(page) && !page.url().includes("present=1"))
    await expect(page.getByRole("button", { name: /Open account menu/ })).toBeVisible();
  // Found and selected in one step, on screen only: Proposals holds a print-only copy of the document, and Back swaps screens a frame
  // after the URL.
  await page.waitForFunction((t) => {
    const el = [...document.querySelectorAll(".doc .line")].find((l) => l.textContent!.trim() === t && l.checkVisibility());
    if (!el) return false;
    const r = document.createRange();
    r.selectNodeContents(el);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(r);
    el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    return true;
  }, text);
}

export function patchStructuralFixture(page: Page, configure?: (set: any) => void, citations = false) {
  const structural = JSON.parse(readFileSync(new URL("../../fixtures/structural-numbering.json", import.meta.url), "utf8")) as {
    base: string[];
    edits: Record<string, [number, number, string[]][]>;
  };
  return patch(page, (json) => {
    const set = birthdayParty(json);
    set.documents[0].base.text = structural.base.join("\n");
    const template = proposal(json, "2");
    set.proposals = Object.entries(structural.edits).map(([id, edits], i) => ({
      ...template,
      id,
      number: i + 1,
      title: `Fixture ${id}`,
      parentId: undefined,
      behind: undefined,
      status: "recommended",
      locked: false,
      state: "open",
      edits: { bylaws: edits },
      alternatives: [],
      blanks: {},
    }));
    if (citations) {
      const referring = set.documents[0];
      const named = set.config.documents.find((doc: { id: string }) => doc.id === "bylaws");
      // The reference reads "of the <title>", so this fixture's title carries no article of its own.
      const title = (named.title = named.title.replace(/^The /, ""));
      const reference = (section: number) => `See Article IV, Sec. ${section} of the ${title}.`;
      set.config.documents.push({ id: "rules", title: "Rules" });
      set.documents.push({ ...referring, id: "rules", base: { ...referring.base, text: reference(5) } });
      set.proposals.push({
        ...set.proposals[0],
        id: "H",
        number: 8,
        title: "Conform dues citation",
        edits: { rules: [[0, 1, [reference(4)]]] },
      });
    }
    configure?.(set);
  });
}

/** A proposal page sidebar button, opening More first when it waits in there. */
export async function railAction(page: Page, name: string) {
  const rail = page.getByRole("complementary", { name: "Actions and history" });
  const button = rail.getByRole("button", { name, exact: true });
  const more = rail.getByRole("button", { name: "More actions" });
  await expect(button.or(more).first()).toBeVisible();
  if (!(await button.isVisible())) await more.click();
  return button;
}

/** Press one of the proposal page's sidebar actions (Set status, Record a placement vote, Competing versions…). */
export const recordAction = async (page: Page, name: string) => (await railAction(page, name)).click();

/** Open the selection menu's More list (Amend, Comment on #id, Share this passage live there). */
export async function openMore(page: Page) {
  const more = page.locator(".selection-menu").getByRole("button", { name: "More", exact: true });
  await expect(more).toBeVisible({ timeout: 1000 });
  if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
}

/** "Change this" on a selection, then the card's link when the change opened on the paragraph itself. */
export async function openFullEditor(page: Page) {
  await page.locator(".selection-menu").getByRole("button", { name: "Change this" }).click();
  const link = page.getByRole("button", { name: "Open in the full editor" });
  const editor = page.getByRole("region", { name: "Propose a change" });
  await expect(link.or(editor).first()).toBeVisible();
  if (await link.isVisible()) await link.click();
}

/** From a selection on Text, open the full editor through the card's link, with a title and a reason. */
export async function fullEditor(page: Page) {
  await openFullEditor(page);
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel("Title").fill("Filed from the text");
  const reason = editor.getByRole("textbox", { name: "Why?" });
  if (await reason.count()) await reason.fill("Fixes a typo.");
  await editor
    .getByLabel(/^Your wording/)
    .first()
    .focus();
}

/** Makes #`id` an amendment to #`parentId` with its vote open. */
export const voteOpenOn = (json: any, id: string, parentId: string) =>
  Object.assign(proposal(json, id), {
    parentId,
    depth: 1,
    status: "pending",
    locked: true,
    considerationHistory: [{ id: "1", action: "begin", boundRev: 1, by: "Chris Chair", date: "2026-12-20" }],
  });

/** Everything read, nothing waiting. At rest the page draws nothing for it, so the lists carry a mark. */
export async function nothingWaiting(page: Page) {
  await expect(page.locator(".above[data-nothing-waiting]")).toBeAttached();
}

/** A note's rarer actions stand behind its "…" where it has Comment or Change the wording (DESIGN §8): opens it and gives one row. */
export async function noteRow(note: Locator, name: string, role: "button" | "link" = "button") {
  const more = note.getByRole("button", { name: /^More for #/ });
  const row = note.getByRole(role, { name, exact: true });
  if (!(await row.isVisible())) await more.click(); // already open: a second press would close it
  return row;
}

/** Enter with the caret inside the text, where a line break would show. */
export async function pressEnterMid(box: Locator) {
  await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 4)); // inside a word: beside a space, a break would vanish into it
  await box.press("Enter");
}
