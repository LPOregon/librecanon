// The invariant crawl: one pass over every screen as the chair, a member and a nonvoting member on a lived-in instance
// (fixtures/lived-in.sql, or the one CRAWL_STATE names; loaded by `node e2e/backend/start.mjs --lived-in`; run with `npm run e2e:lived-in`), then one test per
// rule the committee's pages must keep. A rule that fails today is declared with its defect in `rule(...)`: the suite stays green,
// and the day the defect is fixed the test XPASSes loudly and the declaration comes out. Nothing here fixes the app.
//
// A declared rule counts only a `Violation` as its defect: any other error (a selector that moved, a timeout, an empty crawl) is
// recorded and turns the last test red, so a broken test can't hide behind `test.fail`. The file is serial: the first unexpected
// result (a red plain test, or an XPASS) skips the rules after it, 2b included, so fix and re-run to see the rest.
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { readStoredZip } from "../../test/read-zip";
import { publishableMinority } from "../../core/edition";
import type { Snapshot } from "../../core/snapshot";
import { chooseSection } from "../helpers";
import { ADMIN_EMAIL, ISSUER } from "./constants.mjs";

test.describe.configure({ mode: "serial" });

const BASE = "http://127.0.0.1:8788"; // the app's port in playwright.lived-in.config.ts
type Role = "chair" | "member" | "nonvoting";
// The databases the crawl can run on: CRAWL_STATE names one (start.mjs loads fixtures/<name>.sql), and `npm run e2e:lived-in` alone is
// "lived-in". Larkspur is a co-op with two documents whose adopted text changed in mid-year and whose 2027 year is closed.
const STATES: Record<string, { set: string; roles: { chair: string } & Partial<Record<Role, string>>; now: string }> = {
  "lived-in": {
    set: "birthday-party",
    roles: { chair: "peg@sim.example", member: "hal@sim.example", nonvoting: "cleo@sim.example" },
    now: "2026-12-09T20:00:00-08:00", // a Wednesday evening in Los Angeles, which is already 10 Dec in UTC
  },
  "larkspur-closed-2028": {
    set: "larkspur",
    roles: { chair: "ruth@sim.example", member: "joel@sim.example" },
    now: "2026-12-28T20:00:00-08:00",
  },
  // What a random run of worker/sequences.test.ts left (CRAWL_OUT writes it, CRAWL_SQL names the file).
  generated: {
    set: "birthday-party",
    roles: { chair: "chair@example.org", member: "ann@example.org", nonvoting: "nia@example.org" },
    now: "2026-11-17T20:00:00-08:00",
  },
};
const STATE =
  STATES[process.env.CRAWL_STATE ?? "lived-in"] ??
  (() => {
    throw new Error(`CRAWL_STATE=${process.env.CRAWL_STATE}: not one of ${Object.keys(STATES).join(", ")}`);
  })();
/** The rules that name the lived-in round's own proposals, and the checks that the database holds a given case, are for that database only. */
const LIVED = STATE === STATES["lived-in"];
const SET = `#/${STATE.set}`;
const ROLES = STATE.roles;
// People with no role in the set: the instance admin, someone signed in at Access who is on no list, and nobody at all. They are
// shown no committee screen to list by hand, so they get the link walk only.
const OUTSIDERS = { admin: ADMIN_EMAIL, stranger: "nobody@sim.example", visitor: undefined } as const;
type Who = Role | keyof typeof OUTSIDERS;
const REFUSED = { stranger: 403, visitor: 401 } as const;

/** The fixture's own "today". */
const FIXTURE_NOW = new Date(STATE.now);
const FIXTURE_TZ = "America/Los_Angeles";
const FIXTURE_DAY = STATE.now.slice(0, 10);

const tokenFor = async (request: APIRequestContext, email: string) =>
  (await (await request.get(`${ISSUER}/token?email=${encodeURIComponent(email)}`)).text()).trim();

/** What the app says while it waits for an answer. */
const LOADING = /\b(Loading|Reading)\b[^.]*…/;

/** Wait for the screen the last `go` asked for: network quiet, a beat for Svelte to paint, and nothing still loading. */
/** Each page's requests with no answer yet, so a crawl that waits for one says which. */
const unanswered = new WeakMap<Page, Set<string>>();

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {
    throw new Error(`${page.url()} is still waiting for: ${[...(unanswered.get(page) ?? [])].join(", ") || "nothing seen"}`);
  });
  await page.waitForTimeout(150);
  // "networkidle" stays reached after the first load, so a screen that fetches on a hash change (a published edition) is waited for here.
  await expect(page.locator('[role="status"][aria-label^="Loading"]'), `${page.url()} stayed on Loading`).toHaveCount(0, {
    timeout: 15_000,
  });
  // The ones with their words in sight: "Loading the people…", "Reading the log…".
  await expect(page.locator("main").getByText(LOADING).filter({ visible: true }), `${page.url()} is still loading something`).toHaveCount(
    0,
    { timeout: 15_000 },
  );
}

/** Move within the already-open app (a hash change, not a reload) and let the screen draw. */
async function go(page: Page, hash: string) {
  if (page.url() === "about:blank") await page.goto("/" + hash);
  else await page.evaluate((h) => void (location.hash = h), hash);
  await settle(page);
}

/** Click a radio-style choice by its label and wait until that radio is the checked one. */
async function pick(page: Page, name: string) {
  await page.locator("label", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).click({ timeout: 10_000 });
  await expect(page.getByRole("radio", { name, exact: true })).toBeChecked();
}

/** What went wrong on a page with no rule looking at it: an uncaught error, a logged one, or a request the server refused. */
const faults: string[] = [];

/** Run `use` in a fresh browser context, signed in unless the role is the visitor, opened on `hash`; the context is always closed. */
async function as<T>(
  browser: Browser,
  request: APIRequestContext,
  role: Who,
  use: (page: Page) => Promise<T>,
  { hash = SET, timezoneId = FIXTURE_TZ, pin = true } = {},
): Promise<T> {
  const email = { ...ROLES, ...OUTSIDERS }[role];
  const context = await browser.newContext({
    baseURL: BASE,
    timezoneId,
    viewport: { width: 1366, height: 900 },
    extraHTTPHeaders: email ? { "cf-access-jwt-assertion": await tokenFor(request, email) } : {},
  });
  try {
    const page = await context.newPage();
    const at = () => `${role} · ${new URL(page.url()).hash}`;
    page.on("pageerror", (e) => faults.push(`${at()}: uncaught ${e.message}`));
    // Chromium logs every refused request as a console error too; the response listener already has those.
    page.on("console", (m) => {
      if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) faults.push(`${at()}: logged ${m.text()}`);
    });
    page.on("response", (r) => {
      const path = new URL(r.url()).pathname;
      // The one refusal that is the design: someone with no role is told so when the app asks who they are and what it may show.
      if (r.status() === REFUSED[role as keyof typeof REFUSED] && /^\/api\/(snapshot|session)$/.test(path)) return;
      if (r.status() >= 400) faults.push(`${at()}: ${r.status()} ${r.request().method()} ${path}`);
    });
    const waiting = new Set<string>();
    unanswered.set(page, waiting);
    const named = (r: { method(): string; url(): string }) => `${r.method()} ${new URL(r.url()).pathname}`;
    page.on("request", (r) => waiting.add(named(r)));
    for (const end of ["requestfinished", "requestfailed"] as const) page.on(end as "requestfinished", (r) => waiting.delete(named(r)));
    // A request with no response at all has no line above; one the app cancelled itself is not a fault.
    page.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "";
      if (why !== "net::ERR_ABORTED") faults.push(`${at()}: ${r.method()} ${new URL(r.url()).pathname} failed (${why})`);
    });
    // Playwright dismisses a native confirm unseen. Each is kept for rule 19 like the editor's own question; only "Discard…?" is
    // answered yes, so the sheet closes and nothing else a confirm guards (a withdrawal, a filing) is ever done.
    page.on("dialog", (d) => {
      asked.push(`${at()}: ${d.message()}`);
      void (d.message().startsWith("Discard") ? d.accept() : d.dismiss());
    });
    // Only Date.now/new Date are fixed (timers still run): a row dated after this day is "in the future" whatever the real date is.
    if (pin) await page.clock.setFixedTime(FIXTURE_NOW);
    await go(page, hash);
    return await use(page);
  } finally {
    await context.close();
  }
}

// What one page showed. Everything the rules read is taken in the browser once, so most rules never touch a page.
type Timeline = { label: string; items: { head: string; metas: string[]; text: string }[] };
type Seen = {
  role: Who;
  screen: string;
  /** Every in-app link on the page, and whether the page says that what was asked for is not there. */
  links: string[];
  lost: boolean;
  /** The whole page, header included. */
  whole: string;
  /** For a screen the link walk reached: the screen that showed the link. */
  from?: string;
  text: string;
  blocks: string[];
  timelines: Timeline[];
  chip: string;
  headMeta: string;
  wordingHeadings: string[];
  itemHeadings: string[];
  /** What each button in sight, or in a menu of the page, is called. */
  buttons: string[];
  /** Paragraphs drawn with the marks of two or more proposals, and the changed places in them that name none or the wrong one. */
  shared: number;
  unnamed: string[];
};
type DialogSeen = { role: Role; screen: string; title: string; body: string; hasField: boolean; blocks: string[] };
type FilterSeen = { role: Role; filter: string; header: string; rows: number; ids: string[]; recommended: number; conflicted: number };
type StatusDef = { id: string; label: string; decided?: boolean; in_package?: boolean; enables_fold?: boolean };
type Proposal = {
  id: string;
  revision: number;
  title: string;
  author: string;
  status: string;
  state: string;
  locked: boolean;
  minorityReport?: { for: string };
  edits: Record<string, unknown[]>;
  parentId?: string;
  statusHistory: { id: string; note?: string; reconsiders?: string }[];
};

/** Opens what is folded away, or no rule reads it: the admin log loads only then. Not a "More" menu, which would cover the screen. */
async function unfold(page: Page) {
  const opened = await page.evaluate(() => {
    const folded = [...document.querySelectorAll<HTMLDetailsElement>("main details:not([open], .more)")];
    for (const d of folded) d.open = true;
    return folded.length;
  });
  if (opened) await settle(page);
}

const capture = async (page: Page, role: Who, screen: string): Promise<Seen> => {
  await unfold(page);
  return page.evaluate(
    ([role, screen]) => {
      const main = document.querySelector("main") ?? document.body;
      const shown = (e: Element) => !e.closest("dialog") || !!e.closest("dialog[open]");
      const chipEl = main.querySelector(".head .chip")?.cloneNode(true) as HTMLElement | undefined;
      chipEl?.querySelector(".vote")?.remove();
      // Whose words (SPEC §6): each mark carries its owners, and a place is named after its last mark.
      const unnamed: string[] = [];
      let shared = 0;
      const owned = (el: Element) => el.getAttribute("data-owners")?.split(" ") ?? [];
      const aside = ".versions, .versions-menu, .conflict, .note, .meta, .insertion-context";
      type Read = { mark: Element } | { name: string } | { words: true };
      const readOut = (node: Element, out: Read[]) => {
        for (const child of node.childNodes) {
          if (!(child instanceof Element)) {
            if (child.nodeType === Node.TEXT_NODE && child.textContent!.trim()) out.push({ words: true });
          } else if (child.matches(".by")) out.push({ name: (child as HTMLElement).dataset["by"]! });
          else if (child.matches("del, ins")) {
            if (child.textContent!.trim()) out.push({ mark: child });
          } else if (child.matches(".contested")) out.push({ words: true });
          else if (!child.matches(`${aside}, .blank-choice`)) readOut(child, out);
        }
        return out;
      };
      const judge = (block: Element) => {
        const read = readOut(block, []);
        read.forEach((item, i) => {
          if (!("mark" in item)) return;
          const owners = item.mark.getAttribute("data-owners");
          // Marks of the same owners in a row are one place.
          const after = read.slice(i + 1).find((next) => !("mark" in next) || next.mark.getAttribute("data-owners") !== owners);
          const due = owners
            ?.split(" ")
            .map((id) => `#${id}`)
            .join(" ");
          if (!due || !after || !("name" in after) || after.name !== due)
            unnamed.push(`“${item.mark.textContent!.trim().slice(0, 60)}” is not followed by ${due ?? "its proposal's number"}`);
        });
      };
      const blocks = (root: Element) => [...root.querySelectorAll("p, h2, h3")].filter((b) => !b.closest(aside));
      for (const hunk of main.querySelectorAll(".doc .hunk[data-owners]"))
        if (owned(hunk).length > 1 && blocks(hunk).some((b) => b.querySelector("del, ins"))) {
          shared++;
          blocks(hunk).forEach(judge);
        }
      for (const block of main.querySelectorAll(".doc .text-cell p, .doc .text-cell h2, .doc .text-cell h3")) {
        if (block.closest(aside)) continue;
        if (new Set([...block.querySelectorAll("del[data-owners], ins[data-owners]")].flatMap(owned)).size < 2) continue;
        shared++;
        judge(block);
      }
      return {
        role,
        screen,
        links: [...document.querySelectorAll('a[href^="#/"]')].filter(shown).map((a) => a.getAttribute("href")!),
        lost:
          /Page not found|off the chart/.test(main.querySelector(".empty h1.lead")?.textContent ?? "") ||
          [...main.querySelectorAll("p.lead, h1, h2")].some((e) =>
            /^(No such proposal\.|Passage comment unavailable)$/.test(e.textContent!.trim()),
          ),
        whole: document.body.innerText,
        text: (main as HTMLElement).innerText,
        blocks: [...main.querySelectorAll<HTMLElement>("p, li, dd, dt, td, pre, summary, label, h1, h2, h3, h4, h5, h6, blockquote")]
          .filter(shown)
          .map((e) => e.innerText),
        timelines: [...main.querySelectorAll("ol.timeline")].map((ol) => ({
          label: ol.previousElementSibling?.textContent?.trim() ?? "",
          items: [...ol.children].map((li) => ({
            head: li.querySelector("strong")?.textContent?.trim() ?? "",
            metas: [...li.querySelectorAll(".meta")].map((m) => m.textContent!.trim()),
            text: (li as HTMLElement).innerText,
          })),
        })),
        chip: chipEl?.textContent?.trim() ?? "",
        // The facts line under the title; its dots are CSS, so the items are joined here.
        headMeta: [...main.querySelectorAll(".head p.meta.facts > span")].map((s) => s.textContent!.trim()).join(" · "),
        wordingHeadings: [...main.querySelectorAll("section[data-doc-id] .context-head")].map((h) => h.textContent!.trim()),
        itemHeadings: [...main.querySelectorAll("h3")].map((h) => h.textContent!.replace(/\s+/g, " ").trim()),
        buttons: [...main.querySelectorAll("button, a.btn")]
          .filter((b) => b.checkVisibility({ visibilityProperty: true }) || !!b.closest("[popover]"))
          .map((b) => (b.getAttribute("aria-label") ?? b.textContent!).replace(/\s+/g, " ").trim()),
        shared,
        unnamed,
      };
    },
    [role, screen] as const,
  );
};

const snapshot = async (request: APIRequestContext) =>
  (await (
    await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ROLES.chair) } })
  ).json()) as Snapshot & {
    sets: { proposals: Proposal[]; config: { name: string; statuses: StatusDef[]; documents: { id: string; title: string }[] } }[];
  };

/** Sheets that asked "Discard what you typed?" on the way out although the crawl typed nothing in them. */
const asked: string[] = [];
/** The documents the Reports screen offered with nothing selected; none on a database with nothing recommended. */
let reportViews: string[] = [];
async function closeDialogs(page: Page, at?: string) {
  const discard = page.getByRole("button", { name: "Discard wording" });
  for (let i = 0; i < 4 && (await page.locator("dialog[open]").count()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    // Looked for after each Escape: a second one can close the sheet with its question still unanswered, and unrecorded.
    if (await discard.isVisible()) {
      if (at) asked.push(at);
      await discard.click();
      await page.waitForTimeout(150);
    }
  }
  if (await page.locator("dialog[open]").count())
    await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).click({ timeout: 2000 });
  // A sheet still open would sit over every later click until the whole crawl timed out.
  await expect(page.locator("dialog[open]"), `a dialog would not close${at ? ` (${at})` : ""}`).toHaveCount(0, { timeout: 3000 });
}

/** What the topmost open dialog says: its title, its body without header/footer/buttons, whether it has a field, its lines. */
const readDialog = async (page: Page, role: Role, screen: string): Promise<DialogSeen> => {
  await expect(page.locator("dialog[open]").last(), `${role} · ${screen} has loaded`).not.toContainText(LOADING, { timeout: 15_000 });
  return page.evaluate(
    ([role, screen]) => {
      const d = [...document.querySelectorAll<HTMLElement>("dialog[open]")].at(-1)!;
      const bare = d.cloneNode(true) as HTMLElement;
      bare.querySelectorAll("header, footer, button, svg").forEach((e) => e.remove());
      return {
        role,
        screen,
        title: d.querySelector("h2")?.textContent?.trim() ?? "",
        body: bare.textContent!.replace(/\s+/g, " ").trim(),
        hasField: !!bare.querySelector("input, select, textarea"),
        blocks: d.innerText.split("\n"),
      };
    },
    [role, screen] as const,
  );
};

/** Openers that were on the page and clicked but showed no dialog: rule 5 can't judge a dialog that never opened. */
const noDialog: string[] = [];

/** Open each of these (those on the screen), record what the dialog says, close it. Only openers that look at or ask; none that act. */
async function openDialogs(page: Page, role: Role, screen: string, openers: RegExp[]): Promise<DialogSeen[]> {
  const out: DialogSeen[] = [];
  for (const name of openers) {
    const button = page.getByRole("button", { name }).first();
    if (!(await button.count())) {
      // The proposal page's rarer actions wait under More.
      const more = page.getByRole("button", { name: "More actions" });
      if (!(await more.isVisible())) continue;
      await more.click();
      if (!(await button.count())) {
        await page.keyboard.press("Escape");
        continue;
      }
    }
    const label = `${screen} › ${name.source.replace(/[\^$]/g, "")}`;
    await button.click();
    const shown = await page
      .locator("dialog[open]")
      .last()
      .waitFor({ state: "visible", timeout: 1500 })
      .then(
        () => true,
        () => false,
      );
    if (!shown) {
      noDialog.push(`${role} · ${label}`);
      continue;
    }
    out.push(await readDialog(page, role, label));
    await closeDialogs(page, `${role} · ${label}`);
  }
  return out;
}

const DIALOG_OPENERS = [
  /^Correct the count/,
  /^View decided wording/,
  /^View wording/,
  /^Amend$/,
  /^Try out a wording$/,
  /^Record as agreed wording$/,
  /^Set status$/,
  /^Declare as minority report$/,
  /^Goes with$/,
  /^Sign$/,
  /^Suggest wording$/,
];

const HELP_SCREENS = ["Bylaws", "Proposals", "Proposal", "Combined", "Reports", "Admin"];

async function filterRows(page: Page, role: Role): Promise<FilterSeen[]> {
  const out: FilterSeen[] = [];
  const read = async (filter: string) =>
    out.push(
      await page.evaluate(
        ([role, filter]) => {
          const rows = [...document.querySelectorAll<HTMLElement>(".rows > li")];
          return {
            role,
            filter,
            header:
              [...document.querySelectorAll("main p")]
                .map((p) => p.textContent!.trim())
                .find((t) => /^\d+ (of \d+ )?proposals?\b/.test(t)) ?? "",
            rows: rows.length,
            ids: rows.map((r) => r.querySelector("a.id")!.textContent!.trim().slice(1)),
            recommended: rows.filter((r) => [...r.querySelectorAll(".chip")].some((c) => /^Recommended/.test(c.textContent!.trim())))
              .length,
            // One clash names the other ("conflicts with #4.2"), more are counted.
            conflicted: rows.filter((r) => /\b\d+ conflicts\b|conflicts with #/.test(r.innerText)).length,
          };
        },
        [role, filter] as const,
      ),
    );
  // Every "Label N" filter button, whatever it is called: a new status filter is crawled without a test change.
  const names = (
    await page.getByRole("button", { name: /^\D+ \d+$/ }).evaluateAll((els) => els.map((e) => e.textContent!.replace(/\s+/g, " ").trim()))
  ).filter((n) => !/^Select /.test(n));
  for (const name of names) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(150);
    await read(name);
  }
  await page.getByRole("button", { name: /^All \d+$/ }).click();
  await page.getByRole("searchbox").fill("minutes");
  await page.waitForTimeout(250);
  await read('search "minutes"');
  await page.getByRole("searchbox").fill("");
  return out;
}

const seen: Seen[] = [];
const dialogs: DialogSeen[] = [];
const filters: FilterSeen[] = [];
let whole: Awaited<ReturnType<typeof snapshot>>;
let proposals: Proposal[] = [];
let record = ""; // the set as the snapshot gives it, for telling a person's own text from the app's
/** The proposals whose vote is open: locked, and not decided. */
let voting = new Set<string>();
let ids: string[] = [];

/** Combined is crawled for each of these. On another database than the lived-in one: its first selectable proposal, its first two, and all. */
let SELECTIONS = [
  ["C"],
  ["C", "B"],
  ["C", "B", "D"],
  ["1", "5", "B", "G"],
  ["4.2", "4.3"],
  ["5", "5-alt"],
  ["1", "1c", "2", "5"],
  ["4.0", "4.2"],
];

let statuses: StatusDef[] = [];
let reportsAllowed = true;
let setName = "";
let documents: { id: string; title: string }[] = [];

/**
 * Whether a proposal may still count in a selection (SPEC §11): neither it nor anything it amends is withdrawn or decided against, and it is not
 * closed; nor is it a minority report that asks for no change. Written from the record, not from the app's own select.ts, so the two can disagree.
 */
function selectable(id: string): boolean {
  const p = proposals.find((x) => x.id === id)!;
  if (p.state === "closed") return false;
  if (p.minorityReport && p.minorityReport.for !== p.id && Object.values(p.edits).every((e) => !e.length)) return false;
  for (let at: Proposal | undefined = p; at; at = proposals.find((x) => x.id === at!.parentId)) {
    const def = statuses.find((d) => d.id === at!.status);
    if (at.state === "withdrawn" || (def?.decided && !(at.parentId ? def.enables_fold : def.in_package))) return false;
  }
  return true;
}

/** Open Combined for a selection and wait until the screen counts exactly those of it that may still count. */
async function combined(page: Page, sel: string[]) {
  await go(page, `${SET}/combine?sel=${sel.join(",")}`);
  await expect
    .poll(async () => (await page.locator("main").innerText()).match(/(?<!NOT )SELECTED\s+(\d+)/i)?.[1] ?? "0")
    .toBe(String(sel.filter(selectable).length));
}

/** A file's own running head and foot, which are not among its paragraphs. */
const runningHeads: { part: string; at: string; text: string }[] = [];
/** A file a screen let this role download, as paragraphs; Word names its headings by style, a Markdown line by its hashes. */
type Got = { role: Who; screen: string; name: string; kind: "docx" | "txt" | "md"; paras: { heading: boolean; text: string }[]; on: Seen };
const downloads: Got[] = [];
const DOWNLOADS =
  /^(Markdown|Plain text|Word|Download \(Markdown\)|Download adopted text \(Word\)|Download interim report \(\.docx\)|Download full record \(\.zip\))$/;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const docxParas = (xml: string) =>
  xml.split("</w:p>").map((p) => ({
    heading: /<w:pStyle w:val="Heading\d"/.test(p),
    text: [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
      .map((m) => m[1]!)
      .join("")
      .replace(/&(lt|gt|quot|apos|amp);/g, (_, e: string) => ENTITIES[e]!),
  }));

/**
 * Download every file the screen offers (in the view it is showing) and keep its text beside what the screen showed.
 * shortcut: Combined's Markdown (under Export) is not fetched, no rule reads a Markdown file's markup; fetch it when one does.
 */
async function fetchDownloads(page: Page, on: Seen) {
  const buttons = page.getByRole("button", { name: DOWNLOADS });
  // The adopted text's downloads wait under "More", which closes again when one of them is pressed.
  const reveal = async () => {
    const more = page.locator("details.more:not([open])", { has: page.locator("button", { hasText: /^\s*Download \(/ }) });
    if (!(await buttons.count()) && (await more.count())) await more.first().locator("> summary").click();
  };
  await reveal();
  const names = await buttons.evaluateAll((els) => els.map((e) => e.textContent!.replace(/\s+/g, " ").trim()));
  for (const name of new Set(names)) {
    await reveal();
    const button = page.getByRole("button", { name, exact: true }).first();
    await expect(button, `${on.screen}: "${name}" is still offered`).toBeVisible();
    // Off by design when there is nothing to write (a selection in conflict); rule 17 says which files it must have seen.
    if (await button.isDisabled()) continue;
    const [file] = await Promise.all([page.waitForEvent("download", { timeout: 15_000 }), button.click()]);
    const fileName = file.suggestedFilename();
    const bytes = await readFile(await file.path());
    const kind = fileName.endsWith(".docx") ? "docx" : fileName.endsWith(".txt") ? "txt" : "md";
    const text = fileName.endsWith(".zip") ? (readStoredZip(bytes)["report.md"] ?? "") : bytes.toString("utf8");
    const paras = (
      kind === "docx"
        ? docxParas(readStoredZip(bytes)["word/document.xml"] ?? "")
        : text.split("\n").map((line) => ({ heading: kind === "txt" || /^#{1,6} /.test(line), text: line }))
    ).filter((para) => para.text.trim());
    if (kind === "docx")
      for (const [part, xml] of Object.entries(readStoredZip(bytes)))
        if (/^word\/(header|footer)\d*\.xml$/.test(part))
          for (const { text } of docxParas(xml.replace(/<w:tab\/>/g, "<w:t>\t</w:t>")))
            runningHeads.push(
              ...text
                .split("\t")
                .flatMap((piece) => (piece.trim() ? [{ part, at: `${on.screen} › ${fileName} ${part}`, text: piece }] : [])),
            );
    // A file whose shape changed would otherwise parse to nothing and pass every rule.
    expect(paras.length, `${on.screen} › ${fileName}: paragraphs read`).toBeGreaterThan(0);
    downloads.push({ role: on.role, screen: on.screen, name: fileName, kind, paras, on });
  }
}

/** One visit stands for every link to the same screen that differs only in the line, note, selection or blank it points at. */
const linkKey = (hash: string) => {
  const [path, query = ""] = hash.split("?");
  const params = [...new URLSearchParams(query)].map(([k, v]) => (/^(view|activity|filter)$/.test(k) ? `${k}=${v}` : k.split(".")[0]!));
  return `${path}?${[...new Set(params)].sort().join("&")}`;
};

/**
 * Follow every in-app link this role has been shown, and every link on the screens those lead to, once each: a screen nobody listed
 * here (People, a published edition, a comparison, a second document) is crawled the day something links to it. `known` are the
 * screens already crawled by hand; `entry` are addresses to open first that no link led to.
 */
async function follow(page: Page, role: Who, known: string[], entry: string[] = []) {
  const been = new Set(known.map(linkKey));
  const queue: { hash: string; from?: string }[] = [
    ...entry.map((hash) => ({ hash })),
    ...seen.filter((s) => s.role === role).flatMap((s) => s.links.map((hash) => ({ hash, from: s.screen }))),
  ];
  for (let next; (next = queue.shift());) {
    if (been.has(linkKey(next.hash))) continue;
    been.add(linkKey(next.hash));
    expect(been.size, `${role}: the link walk is not running away`).toBeLessThan(400);
    await go(page, next.hash);
    const got = { ...(await capture(page, role, `Link ${next.hash}`)), ...(next.from && { from: next.from }) };
    seen.push(got);
    queue.push(...got.links.map((hash) => ({ hash, from: got.screen })));
    // A published edition is several documents behind one address: each is read, and downloaded, in turn.
    const views = await page.locator("fieldset.seg:has(input[name='edition-view']) label").allInnerTexts();
    for (const view of views) {
      await pick(page, view.trim());
      await settle(page);
      const shown = { ...(await capture(page, role, `${got.screen} · ${view.trim()}`)), ...(next.from && { from: next.from }) };
      seen.push(shown);
      queue.push(...shown.links.map((hash) => ({ hash, from: shown.screen })));
      await fetchDownloads(page, shown);
    }
    if (!views.length) await fetchDownloads(page, got);
  }
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  whole = await snapshot(request);
  const set = whole.sets[0]!;
  record = JSON.stringify(set);
  proposals = set.proposals;
  statuses = set.config.statuses;
  reportsAllowed = set.config.minority_report?.allowed ?? whole.minorityReport.allowed;
  setName = set.config.name;
  documents = set.config.documents;
  const decided = new Set(set.config.statuses.filter((d) => d.decided).map((d) => d.id));
  voting = new Set(proposals.filter((p) => p.state === "open" && p.locked && !decided.has(p.status)).map((p) => p.id));
  ids = proposals.map((p) => p.id);
  const open = ids.filter(selectable);
  if (!LIVED)
    SELECTIONS = [open.slice(0, 1), open.slice(0, 2), open].filter((sel, i, all) => sel.length && sel.length !== all[i - 1]?.length);
  const pair = LIVED ? ["1", "5"] : open.slice(0, 2);
  for (const role of Object.keys(ROLES) as Role[]) {
    await as(browser, request, role, async (page) => {
      const take = async (hash: string, screen: string) => {
        await go(page, hash);
        seen.push(await capture(page, role, screen));
        await fetchDownloads(page, seen.at(-1)!);
      };
      const help = async (screen: string) => {
        await page.getByRole("button", { name: "Help", exact: true }).click();
        await page.locator("dialog[open]").last().waitFor({ state: "visible" });
        dialogs.push(await readDialog(page, role, `${screen} › Help`));
        await closeDialogs(page);
      };

      await take(`${SET}/text`, "Bylaws");
      await help("Bylaws");
      // The notes beside the text, open: what each person may do there is offered nowhere else. One still to decide, one decided.
      const settled = (id: string) => decided.has(proposals.find((p) => p.id === id)!.status);
      for (const id of [open.find((id) => !settled(id) && !voting.has(id)), open.find(settled)])
        if (id) {
          await go(page, `${SET}/text?note=${id}`);
          const note = page.locator(`.notes .margin-card[data-proposal-id="${id}"]`).first();
          const own = await note
            .locator("button:not(.note-head)")
            .evaluateAll((els) => els.map((b) => (b.getAttribute("aria-label") ?? b.textContent!).replace(/\s+/g, " ").trim()));
          seen.push({ ...(await capture(page, role, `Bylaws, note on #${id}`)), buttons: own });
        }

      // The meeting's bar, and its list with two ticked for one result. Nothing is recorded, and ending it leaves no list behind.
      const begin = page.getByRole("button", { name: "Start meeting", exact: true });
      if (role === "chair" && (await go(page, `${SET}/text`), await begin.isVisible())) {
        await begin.click();
        const bar = page.getByRole("region", { name: "Meeting", exact: true });
        seen.push(await capture(page, role, "Bylaws, meeting started"));
        await bar.getByRole("button", { name: "List of items" }).click();
        const boxes = bar.getByRole("checkbox");
        const several = (await boxes.count()) > 1;
        // The fixture's own record must hold the case; a generated one may have little left to decide.
        if (LIVED && !process.env.CRAWL_STATE) expect(several, "two items that one result can be recorded for").toBe(true);
        if (several) {
          for (const i of [0, 1]) await boxes.nth(i).check();
          seen.push(await capture(page, role, "Bylaws, meeting's list"));
          const step = bar.getByRole("group", { name: "Decision on the ticked items" });
          await step.locator('[data-opens^="status:"]').first().click();
          seen.push(await capture(page, role, "Bylaws, one result for several"));
          await step.getByRole("button", { name: "Back", exact: true }).click();
        }
        await bar.getByRole("button", { name: "Close the list" }).click();
        await bar.getByRole("button", { name: "End meeting" }).click();
        await page.getByRole("button", { name: "Dismiss" }).click();
      }

      await take(SET, "Proposals");
      filters.push(...(await filterRows(page, role)));
      dialogs.push(...(await openDialogs(page, role, "Proposals", [/^Committee ranking$/, /^Set report order$/, /^New proposal$/])));
      const agenda = page.getByRole("button", { name: /^Next meeting \d+$/ });
      if (await agenda.count()) {
        await agenda.click();
        dialogs.push(...(await openDialogs(page, role, "Proposals, Next meeting", [/^Set meeting order$/])));
        await page.getByRole("button", { name: /^All \d+$/ }).click();
      }
      await help("Proposals");

      for (const id of ids) {
        await go(page, `${SET}/p/${id}`);
        await expect(page.locator(".proposal-title .id", { hasText: new RegExp(`^#${id.replace(/\./g, "\\.")}$`) })).toBeVisible();
        // A report that asks for no change has no wording to switch between, nor has one whose words the text or its parent has (SPEC §5): it
        // is read once, and says which it is.
        const worded = (await page.locator("input[name='wording-view']").count()) > 0;
        if (!worded)
          await expect(page.locator("main")).toContainText(
            /The signers ask that the text stay as it is\.|Its wording is the same as #\S+’s\.|This is in the adopted text now\./,
          );
        for (const view of worded ? ["Proposed wording", "Redline"] : ["Proposed wording"]) {
          if (worded) await pick(page, view);
          seen.push(await capture(page, role, `Proposal #${id} · ${view}`));
        }
        if (!LIVED || ["2", "5", "7", "9", "B", "C", "E", "F"].includes(id)) {
          if (worded) await pick(page, "Proposed wording");
          dialogs.push(...(await openDialogs(page, role, `Proposal #${id}`, DIALOG_OPENERS)));
        }
      }
      await help("Proposal");

      for (const sel of SELECTIONS) {
        await combined(page, sel);
        seen.push(await capture(page, role, `Combined ${sel.map((s) => "#" + s).join(" ")}`));
      }
      await help("Combined");

      for (const [hash, suffix] of [
        [`${SET}/reports`, ""],
        [`${SET}/reports?sel=${pair.join(",")}`, ` with ${pair.map((id) => "#" + id).join(", ")} selected`],
      ] as const) {
        await go(page, hash);
        // With nothing recommended yet the screen has no Report to switch between: it is read once as it stands.
        const views = await page.locator("fieldset.seg:has(input[name='reports-view']) label").allInnerTexts();
        if (!suffix) reportViews = views;
        for (const view of views) {
          await pick(page, view);
          await settle(page);
          seen.push(await capture(page, role, `Reports · ${view}${suffix}`));
          if (view === "Report" && !suffix) await fetchDownloads(page, seen.at(-1)!);
        }
        if (!views.length) seen.push(await capture(page, role, `Reports${suffix}`));
      }
      dialogs.push(...(await openDialogs(page, role, "Reports", [/^Publish edition/])));
      await help("Reports");

      await take(`${SET}/admin`, "Admin");
      await help("Admin");

      await follow(page, role, [
        SET,
        `${SET}/text`,
        `${SET}/admin`,
        `${SET}/reports`,
        `${SET}/reports?sel=`,
        `${SET}/combine?sel=`,
        ...ids.map((id) => `${SET}/p/${id}`),
      ]);
    });
  }
  for (const who of Object.keys(OUTSIDERS) as (keyof typeof OUTSIDERS)[])
    await as(browser, request, who, (page) => follow(page, who, [], ["#/", SET, `${SET}/text`, "#/admin"]), { hash: "#/" });
});

/** The defect a rule names, and nothing else, makes it fail. */
class Violation extends Error {}
const none = (bad: string[]) => {
  const unique = [...new Set(bad)];
  if (unique.length) throw new Violation(unique.join("\n"));
};

/** Errors a declared rule threw that were not its defect (a moved selector, a timeout, an empty crawl): the last test fails on any. */
const broken: string[] = [];

/** With CRAWL_ALL=1 a rule's violations are kept here and the last test lists them all: one run shows what a new database breaks. */
const found: string[] = [];

type Fixtures = { browser: Browser; request: APIRequestContext };
/** `test.skip()` inside a body leaves by throwing: that is neither a violation nor a broken rule. */
const skipped = () => test.info().expectedStatus === "skipped";
/** A rule that fails today names the defect (one line); give `undefined` once the app is fixed and the declaration goes. */
const rule = (title: string, defect: string | undefined, body: (fx: Fixtures) => Promise<void> | void) =>
  defect
    ? test.fail(`${title} [defect: ${defect}]`, { annotation: { type: "defect", description: defect } }, async ({ browser, request }) => {
        try {
          await body({ browser, request });
        } catch (e) {
          if (!(e instanceof Violation) && !skipped()) broken.push(`${title}: ${String(e).slice(0, 300)}`);
          throw e;
        }
      })
    : test(title, async ({ browser, request }) => {
        try {
          await body({ browser, request });
        } catch (e) {
          if (!process.env.CRAWL_ALL || skipped()) throw e;
          found.push(`${title}\n${String(e).slice(0, 4000)}`);
        }
      });
/** A rule written for the lived-in round's own proposals and headings: skipped on any other database. */
const livedIn: typeof rule = (title, defect, body) => (LIVED ? rule(title, defect, body) : test.skip(title, () => {}));
/** The case a rule judges: the lived-in database must hold it; on another without it the rule is skipped, not passed on nothing. */
const needs = (has: boolean, what: string) => {
  if (LIVED) expect(has, `the fixture has ${what}`).toBe(true);
  else test.skip(!has, `this database has no ${what}`);
};

const where = (s: { role: Who; screen: string }) => `${s.role} · ${s.screen}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE = new RegExp(`\\b(\\d{1,2}) (${MONTHS.join("|")}) (\\d{4})\\b`);
const dayOf = (text: string) => {
  const m = text.match(DATE);
  return m ? `${m[3]}-${String(MONTHS.indexOf(m[2]!) + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : undefined;
};
const idsIn = (line: string) => [...line.matchAll(/#([A-Za-z0-9][\w.-]*)/g)].map((m) => m[1]!.replace(/[.-]+$/, ""));
/** "#5" is mentioned, "#5-alt" and "#5.1" are not. */
const mentions = (text: string, id: string) => new RegExp(`#${id.replace(/\./g, "\\.")}(?![\\w-]|\\.\\w)`).test(text);
const proposalPages = () => seen.filter((s) => s.screen.startsWith("Proposal #"));
const plainWording = () => proposalPages().filter((s) => s.screen.endsWith("Proposed wording"));
const scopeLine = /This notice covers|Selection from Combined|Applied in the full text|Recommended proposals/;

rule("the crawl reached every screen as every role", undefined, () => {
  if (LIVED) expect(reportViews).toEqual(["Report", "Notice", "Full text as amended (unofficial)"]);
  for (const role of Object.keys(ROLES)) {
    const mine = seen.filter((s) => s.role === role).map((s) => s.screen);
    const named = mine.filter((screen) => !screen.startsWith("Link "));
    expect(named.length, role).toBeGreaterThan(ids.length * (STATE === STATES["generated"] ? 1 : 2) + (LIVED ? 10 : 3));
    expect(named.filter((screen) => screen.startsWith("Combined ")).length, `${role}'s Combined selections`).toBeGreaterThanOrEqual(
      SELECTIONS.length,
    );
    expect(mine.length - named.length, `${role}'s link walk`).toBeGreaterThan(0);
    for (const screen of ["Bylaws", "Proposals", "Admin", ...reportViews.map((view) => `Reports · ${view}`)])
      expect(mine, role).toContain(screen);
    const helps = dialogs.filter((d) => d.role === role && d.screen.endsWith("› Help")).map((d) => d.screen.replace(" › Help", ""));
    expect(helps, `${role}'s Help dialogs`).toEqual(HELP_SCREENS);
  }
  expect(dialogs.length).toBeGreaterThan(30);
  for (const who of Object.keys(OUTSIDERS)) expect(seen.filter((s) => s.role === who).length, who).toBeGreaterThan(0);
});

rule("1 · no Markdown markup in any rendered text", undefined, () => {
  // A bullet a person typed into wording is their text, shown as typed; one the record does not hold came from the app.
  // shortcut: only the live set is searched, so a typed bullet that survives in a published edition alone is reported as the app's (a
  // false alarm, never a miss); read the editions too when that first happens.
  const typed = (b: string) =>
    b
      .split("\n")
      .filter((l) => /^\s*•\s/.test(l))
      .every((l) => record.includes(JSON.stringify(l.trim()).slice(1, -1)));
  const markup = [
    /^\s{0,3}#{1,6}\s+\S/m,
    /\*\*[^*\n]+\*\*/,
    /^\s*-\s/m,
    /\[\[[^\]\n]+\]\]/,
    { test: (b: string) => /^\s*•\s/m.test(b) && !typed(b) },
  ];
  const everything = [
    ...seen.map((s) => ({ at: where(s), blocks: s.blocks })),
    ...dialogs.map((d) => ({ at: where(d), blocks: d.blocks })),
  ];
  expect(everything.length).toBeGreaterThan(0);
  none(
    everything.flatMap(({ at, blocks }) => blocks.filter((b) => markup.some((re) => re.test(b))).map((b) => `${at}: ${b.slice(0, 70)}`)),
  );
});

rule("19 · a dialog opened and closed with nothing typed closes without asking", undefined, () => none(asked));

rule("2a · a history list never runs backwards and never reaches past today", undefined, () => {
  const bad: string[] = [];
  let dated = 0;
  for (const s of plainWording())
    for (const list of s.timelines) {
      const days = list.items.map((i) => dayOf(i.metas.join(" "))).filter((d): d is string => !!d);
      dated += days.length;
      days.forEach((d, i) => {
        if (d > FIXTURE_DAY) bad.push(`${where(s)} · ${list.label}: ${d} is after today (${FIXTURE_DAY})`);
        if (i && d < days[i - 1]!) bad.push(`${where(s)} · ${list.label}: ${d} follows ${days[i - 1]}`);
      });
    }
  if (STATE !== STATES.generated) expect(dated, "dated history rows crawled").toBeGreaterThan(20);
  none(bad);
});

rule("3 · the header counts equal the rows under the current filter", undefined, () => {
  const num = (re: RegExp, header: string) => Number(header.match(re)?.[1] ?? 0);
  expect(filters.length).toBeGreaterThan(LIVED ? Object.keys(ROLES).length * 4 : 0);
  const bad = filters.flatMap((f) => {
    expect(f.header, `${where({ role: f.role, screen: f.filter })} header`).not.toBe("");
    const got = {
      // Under a search the first number is the rows ("5 of 27 proposals …"); else amendments are rows too, counted apart.
      rows: /^\d+ of/.test(f.header) ? num(/^(\d+) of/, f.header) : num(/(\d+) proposals?/, f.header) + num(/(\d+) amendments?/, f.header),
      recommended: num(/(\d+) recommended/, f.header),
      conflicted: num(/(\d+) in conflict/, f.header),
    };
    const want = { rows: f.rows, recommended: f.recommended, conflicted: f.conflicted };
    return JSON.stringify(got) === JSON.stringify(want)
      ? []
      : [`${f.role} · ${f.filter}: header "${f.header}" but the rows are ${JSON.stringify(want)}`];
  });
  none(bad);
});

rule("4 · every id in a scope or summary line appears in the text below it", undefined, () => {
  let lines = 0;
  const bad = seen.flatMap((s) =>
    s.blocks
      .filter((b) => scopeLine.test(b))
      .flatMap((line) => {
        lines++;
        const at = s.text.indexOf(line);
        expect(at, `${where(s)}: scope line found in the page text`).toBeGreaterThanOrEqual(0);
        const below = s.text.slice(at + line.length);
        return idsIn(line)
          .filter((id) => !mentions(below, id))
          .map((id) => `${where(s)}: #${id} is in "${line.slice(0, 60)}" but not in the text below it`);
      }),
  );
  expect(lines, "scope or summary lines crawled").toBeGreaterThan(3);
  none(bad);
});

rule("5 · no open dialog has an empty body, and every opener opens one", undefined, () => {
  const empty = dialogs.filter((d) => !d.body && !d.hasField).map((d) => `${where(d)}: "${d.title}"`);
  expect([...empty, ...noDialog.map((o) => `${o}: clicked, no dialog opened`)]).toEqual([]);
});

rule(
  "6 · a citation warning shown for a selection is still shown when #C is paired with any other proposal",
  undefined,
  async ({ browser, request }) => {
    test.skip(!LIVED, "written for the lived-in round's #C");
    test.setTimeout(480_000);
    await as(browser, request, "chair", async (page) => {
      const warnings = async (sel: string[]) => {
        await combined(page, sel);
        return (await page.locator("main section[aria-label='Citations to review'] li").allInnerTexts()).map((t) =>
          t.replace(/\s+/g, " ").trim(),
        );
      };
      const bad: string[] = [];
      const first = await warnings(["C"]);
      expect(first.length, "the fixture's #C is meant to raise a citation warning").toBeGreaterThan(0);
      for (const id of ids.filter((i) => i !== "C")) {
        const [alone, together] = [await warnings([id]), await warnings(["C", id])];
        for (const w of [...first, ...alone]) if (!together.includes(w)) bad.push(`#C + #${id} lost: ${w.slice(0, 80)}`);
      }
      expect(bad).toEqual([]);
    });
  },
);

livedIn("6b · a deleted-target citation warning survives a conflict joining the selection", undefined, async ({ browser, request }) => {
  await as(browser, request, "chair", async (page) => {
    const deleted = async (sel: string[]) => {
      await combined(page, sel);
      const items = await page.locator("main section[aria-label='Citations to review'] li").allInnerTexts();
      return items.filter((t) => t.includes("Its target is deleted"));
    };
    const alone = await deleted(["C"]);
    expect(alone.length, "the fixture's #C is meant to delete a cited target").toBeGreaterThan(0);
    if (!(await deleted(["C", "4.2", "4.3"])).length) none([`#C + #4.2 + #4.3 lost: ${alone[0]!.slice(0, 80)}`]);
  });
});

// A reconsider row reads "Reopened" (7b), and a proposal whose latest event is a reconsider (the chip then goes back to "Discussing")
// will need 7a to say what the chip should agree with.
rule("7a · the status chip says the vote is open, else agrees with the latest history entry", undefined, () => {
  let checked = 0;
  const bad = plainWording().flatMap((s) => {
    const latest = s.timelines.find((t) => t.label === "History")?.items.at(-1);
    if (!latest) return [];
    checked++;
    const id = s.screen.match(/^Proposal #(\S+)/)![1]!;
    // A closed proposal's chip is its outcome, or there is none; the committee's decision is a plain line beside it (SPEC §19).
    if (proposals.find((p) => p.id === id)?.state === "closed")
      return s.chip.startsWith("Committee: ") ? [`${where(s)}: chip "${s.chip}" on a closed proposal`] : [];
    if (voting.has(id)) return s.chip.startsWith("Vote open") ? [] : [`${where(s)}: chip "${s.chip}" but its vote is open`];
    if (!s.chip) return [`${where(s)}: no status chip`];
    const chip = s.chip;
    // A reopened decision stands no longer: the chip shows where the proposal is now (open again, withdrawn), never a decision.
    const agrees = latest.head.startsWith("Reopened")
      ? !statuses.some((d) => d.decided && chip.startsWith(d.label))
      : chip.startsWith(latest.head);
    return agrees ? [] : [`${where(s)}: chip "${s.chip}" but the latest history entry says "${latest.head}"`];
  });
  if (STATE !== STATES.generated) expect(checked, "pages with a History list").toBeGreaterThan(5);
  if (LIVED) expect(voting.size, "the fixture has an open vote").toBeGreaterThan(0);
  none(bad);
});

rule("7b · a reconsider row is not labelled as a decision", undefined, () => {
  let reconsiders = 0;
  const bad = plainWording().flatMap((s) => {
    const id = s.screen.match(/^Proposal #(\S+)/)![1]!;
    const history = s.timelines.find((t) => t.label === "History")?.items ?? [];
    return (proposals.find((p) => p.id === id)?.statusHistory ?? [])
      .filter((e) => e.reconsiders && e.note)
      .flatMap((e) => {
        const row = history.find((i) => i.text.includes(e.note!));
        expect(row, `#${id}'s reconsider row on its page`).toBeTruthy();
        reconsiders++;
        return /^Reopened/.test(row!.head) ? [] : [`${where(s)}: reconsider row reads "${row!.head}"`];
      });
  });
  if (LIVED) expect(reconsiders, "reconsider rows crawled").toBeGreaterThan(0);
  none(bad);
});

rule("8a · Notice says truly which competing versions it carries", undefined, () => {
  const notices = seen.filter((s) => s.screen.startsWith("Reports · Notice"));
  if (LIVED) expect(notices.length).toBe(Object.keys(ROLES).length * 2);
  needs(notices.length > 0, "Notice");
  const listed = { in: 0, "not in": 0 };
  const bad = notices.flatMap((s) => {
    const scopeBlock = s.blocks.find((b) => /^This notice covers/.test(b));
    // A Notice with nothing recommended in it covers nothing and says so in place of the line.
    const says = scopeBlock || (!LIVED && s.text.includes("No recommended proposal has verified wording for notice."));
    expect(says, `${where(s)} has a "This notice covers" line`).toBeTruthy();
    const scope = idsIn(scopeBlock ?? "");
    // Declared competing versions are named whether or not the Notice carries them: each must stand under the line that is true of it.
    return s.blocks.flatMap((b) => {
      const lead = b.match(/^Competing versions (in|not in) this notice:/)?.[1] as keyof typeof listed | undefined;
      if (!lead) return [];
      const ids = idsIn(b);
      listed[lead] += ids.length;
      return ids
        .filter((id) => {
          const p = proposals.find((p) => p.id === id);
          return lead === "in"
            ? !scope.includes(id) || p?.status === "not-recommended"
            : // Only a version the committee has yet to decide: not decided either way, withdrawn or closed.
              scope.includes(id) || p?.state !== "open" || (p.locked && statuses.find((d) => d.id === p.status)?.decided === true);
        })
        .map((id) => `${where(s)}: "${b}" lists #${id} (${proposals.find((p) => p.id === id)?.status}), scope is ${scope.join(" ")}`);
    });
  });
  if (LIVED) {
    expect(listed.in, "competing versions listed as in a Notice").toBeGreaterThan(0);
    expect(listed["not in"], "competing versions listed as not in a Notice").toBeGreaterThan(0);
  }
  none(bad);
});

rule("8b · Notice carries a minority report the Report carries, and the Report carries one for any proposal it covers", undefined, () => {
  const withMinority = proposals.filter((p) => p.minorityReport);
  needs(withMinority.length > 0, "minority report");
  test.skip(!reportViews.length, "nothing recommended: no live Report or Notice to hold to this");
  const bad: string[] = [];
  let judged = 0;
  for (const role of Object.keys(ROLES)) {
    const [report, notice] = ["Report", "Notice"].map((v) => seen.find((s) => s.role === role && s.screen === `Reports · ${v}`)!.text);
    // Printed for what the committee recommends, which the Notice's own line lists, and on a report's own decision (SPEC §5): the Report
    // also lists what was not recommended, and nothing is printed against that.
    const covered = idsIn(
      seen.find((s) => s.role === role && s.screen === "Reports · Notice")!.blocks.find((b) => /^This notice covers/.test(b)) ?? "",
    );
    // One on its own decision is held to the record, or its absence from the Report would excuse itself.
    const due = new Set(whole.sets.flatMap((s) => publishableMinority(whole, s, new Set(covered))).map((p) => p.id));
    const printed = (p: (typeof withMinority)[number]) =>
      p.minorityReport!.for === p.id ? due.has(p.id) : covered.includes(p.minorityReport!.for);
    for (const p of withMinority.filter(printed)) {
      // A line that says "minority report" and names the minority report or its proposal; a generic hint does not count.
      const carries = (t: string) =>
        t.split("\n").some((l) => /minority report/i.test(l) && (mentions(l, p.id) || mentions(l, p.minorityReport!.for)));
      judged++;
      if (!carries(report!)) bad.push(`${role}: the Report covers #${p.minorityReport!.for} but never shows its minority report #${p.id}`);
      // A minority report on its own decision answers no item of the package, and the Notice prints the package only (SPEC §18).
      else if (p.minorityReport!.for !== p.id && !carries(notice!))
        bad.push(`${role}: the Report carries minority report #${p.id}, the Notice does not`);
    }
  }
  if (LIVED) expect(judged, "minority reports whose proposal the Report covers").toBeGreaterThan(0);
  none(bad);
});

livedIn("10 · the plain Proposed wording view names every section it strikes", undefined, () => {
  const struck = plainWording().filter((s) => s.text.includes("Passage removed"));
  expect(struck.length, "pages that strike a passage").toBeGreaterThan(0);
  const named = struck.flatMap((s) =>
    s.headMeta
      .split(/[·;]/)
      .map(
        (part) =>
          part
            .replace(/\u00a0/g, " ")
            .trim()
            .match(/^Art\. [IVXLC]+ §(\S+)$/)?.[1],
      )
      .filter((section): section is string => !!section)
      .map((section) => ({ s, section })),
  );
  expect(named.length, "struck pages whose facts line names a section").toBeGreaterThan(0);
  none(
    named
      // The facts line cites the section by number ("Art. II §2"); the wording gives its whole heading ("Sec. 2. Title").
      .filter(
        ({ s, section }) =>
          !s.wordingHeadings.some((h) => h.startsWith(`Sec. ${section}.`)) && !s.text.includes(`Passage removed: Sec. ${section}.`),
      )
      .map(({ s, section }) => `${where(s)}: struck "§${section}" is not named in the wording (${s.wordingHeadings.join(" / ")})`),
  );
});

// The fixture's #2 is its own minority report: decided against, and asking for adoption.
rule("12 · no proposal page, Report or Notice lists a minority report under itself", undefined, () => {
  needs(
    proposals.some((p) => p.minorityReport?.for === p.id),
    "minority report on its own decision",
  );
  const bad: string[] = [];
  for (const s of seen) {
    const page = s.screen.match(/^Proposal #(\S+) ·/)?.[1];
    if (!page && !/^Reports · (Report|Notice)/.test(s.screen)) continue;
    let item = page;
    for (const line of s.text.split("\n")) {
      if (!page) item = line.match(/^(?:Minority report )?#(\S+) —/i)?.[1] ?? item;
      if (
        item &&
        /^(Minority reports?( on|:) #|A minority report, #|A minority report has|Minority reports have)/i.test(line) &&
        mentions(line, item)
      )
        bad.push(`${where(s)}: #${item} is pointed at itself: "${line}"`);
    }
  }
  none(bad);
});

rule("13 · the Report and the Notice list each minority report once", undefined, () => {
  const minority = proposals.filter((p) => p.minorityReport);
  needs(minority.length > 0, "minority report");
  const inPackage = (id: string) =>
    proposals.some((p) => p.id === id && p.state === "open" && !p.parentId && statuses.find((d) => d.id === p.status)?.in_package);
  // From the record: the Report prints a section for each report that asks adoption or answers an item of the package; the Notice only
  // names, under its item, one that answers it.
  const printed = minority.filter((p) => p.minorityReport!.for === p.id || inPackage(p.minorityReport!.for)).map((p) => p.id);
  const named = minority.filter((p) => p.minorityReport!.for !== p.id && inPackage(p.minorityReport!.for)).map((p) => p.id);
  if (LIVED) {
    expect(printed.length, "minority reports a Report prints").toBeGreaterThan(0);
    expect(named.length, "minority reports a Notice names").toBeGreaterThan(0);
  }
  const bad: string[] = [];
  let judged = 0;
  for (const s of seen) {
    const view = s.screen.match(/^Reports · (Report|Notice)/)?.[1];
    if (!view) continue;
    judged++;
    // A Notice expects no minority heading at all: without this, headings read from nowhere would pass it.
    expect(s.itemHeadings.length, `${where(s)}: item headings`).toBeGreaterThan(0);
    const lines = s.text.split("\n");
    for (const p of minority) {
      const headings = s.itemHeadings.filter((h) => new RegExp(`^(Minority report )?#${p.id.replace(/\./g, "\\.")} —`).test(h)).length;
      const answers = lines.filter((l) => /^A minority report, #/.test(l) && mentions(l, p.id)).length;
      const due = view === "Report" ? [printed.includes(p.id) ? 1 : 0, 0] : [0, named.includes(p.id) ? 1 : 0];
      if (headings !== due[0] || answers !== due[1])
        bad.push(`${where(s)}: minority report #${p.id} is listed ${headings} times and named ${answers} times, not ${due.join(" and ")}`);
    }
  }
  if (LIVED) expect(judged, "Reports and Notices crawled").toBe(Object.keys(ROLES).length * 4);
  none(bad);
});

// A tie read long after it was written: what it names may since have been decided the other way.
rule("20 · a Depends on line says, after each proposal it names, how that one stands", undefined, () => {
  // Not the published editions: one keeps the standing of its day.
  const lines = [
    ...seen
      .filter((s) => !/\/reports\//.test(s.screen))
      .flatMap((s) =>
        s.blocks
          .flatMap((b) => b.split("\n"))
          .map((text) => ({ at: where(s), kind: text.includes("’s Depends on line") ? "named" : "screen", text })),
      ),
    ...downloads
      .filter((d) => !/\/reports\//.test(d.screen))
      .flatMap((d) =>
        d.paras.map(({ text }, i) => ({
          at: `${where(d)} › ${d.name}`,
          kind: "file",
          text: /^Depends on:\s*$/.test(text) ? `${text} ${d.paras[i + 1]?.text ?? ""}` : text,
        })),
      ),
  ].flatMap(({ at, kind, text }) => {
    const line = /^\s*(?:Named in #\S+’s Depends on line[^:]*|Depends on):(.*)$/.exec(text.replace(/\\/g, ""))?.[1];
    const named = line === undefined ? [] : idsIn(line).filter((id) => ids.includes(id));
    return named.length ? [{ at, kind, line: line!, named }] : [];
  });
  needs(lines.length > 0, "Depends on line that names a proposal");
  if (LIVED) expect([...new Set(lines.map((l) => l.kind))].sort(), "where the lines were read").toEqual(["file", "named", "screen"]);
  // From the record, in the set's own words for a decision: written here, not taken from the app.
  const stands = (id: string): RegExp => {
    const p = proposals.find((x) => x.id === id)!;
    const def = statuses.find((d) => d.id === p.status);
    const exactly = (words: string) => new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
    if (p.state === "withdrawn") return exactly("withdrawn");
    if (def?.decided) return exactly(def.label);
    if (p.state !== "open") return /^(closed|folded into #\S+)$/i;
    return voting.has(id) ? /^vote open/i : exactly("still to decide");
  };
  none(
    lines.flatMap(({ at, line, named }) =>
      named.flatMap((id) => {
        const said = new RegExp(`#${id.replace(/\./g, "\\.")} \\(([^)]*)\\)`).exec(line)?.[1];
        return said !== undefined && stands(id).test(said)
          ? []
          : [`${at}: "${line.trim()}" says #${id} is ${said ?? "nothing"}, not ${stands(id).source}`];
      }),
    ),
  );
});

// A name or date left empty once left its " · " standing at the head of every page of a file.
rule("21 · no line of a file starts or ends with a separator, and nothing prints a missing value", undefined, () => {
  const missing = /\[object |\bundefined\b|\bNaN\b/;
  // In a file a paragraph is a line; on a screen the browser cuts one at each piece that stands by itself.
  const broken = new RegExp(`^\\s*·|·\\s*$|·\\s*·|${missing.source}`);
  // A foot is in every file; the head is where the fault was.
  expect(
    runningHeads.some((h) => h.part.startsWith("word/header")),
    "the running head of a Word file was read",
  ).toBe(true);
  none(
    [
      ...seen.flatMap((s) => s.blocks.map((text) => ({ at: where(s), text, bad: missing }))),
      ...dialogs.flatMap((d) => d.blocks.map((text) => ({ at: where(d), text, bad: missing }))),
      ...downloads.flatMap((d) => d.paras.map((para) => ({ at: `${where(d)} › ${d.name}`, text: para.text, bad: broken }))),
      ...runningHeads.map((h) => ({ ...h, bad: broken })),
    ]
      .filter(({ text, bad }) => bad.test(text) && !record.includes(JSON.stringify(text.trim()).slice(1, -1)))
      .map(({ at, text }) => `${at}: "${text.trim().slice(0, 80)}"`),
  );
});

// A nonvoting adviser may comment and suggest wording, and was once offered "Change the wording". What they may be offered is listed, so a
// new button fails here until somebody has said that it is for them too.
const EGGS = "Read the lunch receipt|Nudge the sleeping porcupine";
const ANYONES = new RegExp(
  `^(${[
    // finding and reading
    "(All|Awaiting decision|Not yet taken up|Next meeting|Held over|Updated|Decided|Goes with|Withdrawn) N",
    "Mine.*|Filter by .*|Add (it|them)|Jump to .*|See it in the text today|Committee ranking|Clear|Clear selection|Select all|Combine N proposals|Previous change|Next change",
    "(Load|Replace with the) recommended proposals|· .* ·|More.*|View .*|Show .*|Hide in the text|Read in context|Present|N changes combined here .*",
    // taking away
    "Copy link|Print|Print N selected|Share|Export|Markdown|Copy as plain text|Download .*",
    // saying something
    "Comment|Comment on #N|Post comment|Reply|Withdraw comment|Suggest a change|Suggest wording",
    EGGS,
  ].join("|")})$`,
);
const plainName = (b: string) => b.replace(/#[\w.-]+/g, "#N").replace(/\d+/g, "N");
rule("22 · someone who may not propose is offered nothing but what anyone on the committee may do", undefined, () => {
  const judged = seen.filter((s) => /^(Proposal #|Proposals$|Combined |Reports|Bylaws, note on )/.test(s.screen) && s.buttons.length);
  const theirs = judged.filter((s) => s.role === "nonvoting");
  needs(theirs.length > 0, "nonvoting member");
  // The chair has more, on the page and in its menus, or the names were not read.
  const chairs = judged.filter((s) => s.role === "chair").flatMap((s) => s.buttons);
  for (const name of LIVED ? ["Open the vote", "Change title", "Change the wording", "New proposal"] : [])
    expect(chairs, "offered to the chair").toContain(name);
  if (LIVED) expect(theirs.filter((s) => s.screen.startsWith("Bylaws, note on ")).length, "notes read as a nonvoting member").toBe(2);
  // The contents list names the document's own headings.
  const headings = new Set(
    whole.sets[0]!.documents.flatMap((d) =>
      d.base.text.split("\n").flatMap((l) => (l.startsWith("#") ? [l.replace(/^#+ /, "").trim()] : [])),
    ),
  );
  none(
    theirs.flatMap((s) => s.buttons.filter((b) => b && !headings.has(b) && !ANYONES.test(plainName(b))).map((b) => `${where(s)}: "${b}"`)),
  );
});

// What "All" leaves out, from the record: an open proposal decided against, and whatever is under one; never a declared minority report,
// which asks the convention to adopt it, where the set allows one. Written here, not taken from the app.
const declared = (p: Proposal): boolean => reportsAllowed && p.minorityReport?.for === p.id;
const against = (p: Proposal): boolean => {
  const def = statuses.find((d) => d.id === p.status);
  if (declared(p)) return false;
  return p.state === "open" && !!def?.decided && (p.parentId === undefined ? !def.in_package : !def.enables_fold);
};
const leftOut = (p: Proposal): boolean => {
  const parent = proposals.find((x) => x.id === p.parentId);
  return !declared(p) && (against(p) || (!!parent && leftOut(parent)));
};

// Counted in two places, by two pieces of code, and once not the same.
rule("24 · a count is the number of rows it stands for, wherever it is said", undefined, () => {
  let totals = 0;
  // "in all" counts every proposal not withdrawn, those "All" leaves out among them.
  const hidden = proposals.filter((p) => p.state !== "withdrawn" && leftOut(p)).length;
  const bad = filters.flatMap((f) => {
    // "Next meeting" lists under its own rows those held over to a later day, and does not count them.
    const own = f.filter.startsWith("Next meeting") ? undefined : / (\d+)$/.exec(f.filter)?.[1];
    const all = filters.find((x) => x.role === f.role && /^All \d+$/.test(x.filter))!.rows;
    const total = /\b(\d+) in all\b/.exec(f.header)?.[1] ?? /^\d+ of (\d+)/.exec(f.header)?.[1];
    if (total) totals++;
    return [
      ...(own && Number(own) !== f.rows ? [`${f.role}: the filter says "${f.filter}" and lists ${f.rows}`] : []),
      ...(total && Number(total) !== all + hidden
        ? [`${f.role} · ${f.filter}: "${f.header}" says ${total} in all, and All lists ${all} with ${hidden} left out`]
        : []),
    ];
  });
  if (LIVED) expect(totals, "filters that say how many there are in all").toBeGreaterThan(Object.keys(ROLES).length * 2);
  // What Reports says of all of them, against what Proposals lists: each proposal is decided, held over or still to decide.
  const judged = new Set<Who>();
  for (const s of seen.filter((s) => /^Reports( · Report)?$/.test(s.screen))) {
    // What is in brackets names some of those counted.
    const line = /Where things stand: ([^\n]*)/
      .exec(s.text)?.[1]
      ?.replace(/ ?\([^)]*\)/g, "")
      .split(/\.(?: |$)/)[0];
    if (line === undefined) continue;
    judged.add(s.role);
    const said = [...line.matchAll(/(\d+) ([^,]*)/g)].map((m) => ({ n: Number(m[1]), of: m[2]! })).filter((x) => !/amendment/.test(x.of));
    const sum = (of: (words: string) => boolean) => said.filter((x) => of(x.of)).reduce((n, x) => n + x.n, 0);
    const [open, held] = [/still to decide/, /held over/].map((re) => sum((w) => re.test(w)));
    const header = (filter: RegExp) => filters.find((f) => f.role === s.role && filter.test(f.filter))?.header ?? "";
    const listed = (filter: RegExp) => Number(/(\d+) proposals?/.exec(header(filter))?.[1] ?? 0);
    // A vote took these out of the report: Proposals says so, and the line leaves them out.
    const removed = Number(/(\d+) removed from report/.exec(header(/^Decided /))?.[1] ?? 0);
    const says = { decided: sum((w) => !/still to decide|held over/.test(w)), held, open };
    const lists = { decided: listed(/^Decided /) - removed, held: listed(/^Held over /), open: listed(/^Awaiting decision /) };
    if (JSON.stringify(says) !== JSON.stringify(lists))
      bad.push(`${where(s)}: "${line}" makes ${JSON.stringify(says)}, and Proposals lists ${JSON.stringify(lists)}`);
  }
  if (LIVED) expect([...judged].sort(), "who read where things stand").toEqual(Object.keys(ROLES).sort());
  none(bad);
});

// Two blocks under one bare title, and nothing to say which passage either was.
rule(
  "25 · the interim report says, of an item that changes several places in one document, which place each change is in",
  undefined,
  () => {
    const textOf = (doc: string) => whole.sets[0]!.documents.find((d) => d.id === doc)?.base.text.split("\n") ?? [];
    // From the record: the headings its edits stand under.
    const placesIn = (doc: string, edits: unknown[]) => {
      const lines = textOf(doc);
      return new Set(
        (edits as [number, number, string[]][]).map(([start, end]) =>
          lines.findLastIndex((l, i) => (i < start || (i === start && end > start)) && l.startsWith("#")),
        ),
      ).size;
    };
    const many = new Map(
      proposals.flatMap((p) => {
        const most = p.parentId ? 0 : Math.max(0, ...Object.entries(p.edits).map(([doc, edits]) => placesIn(doc, edits)));
        return most > 1 ? [[p.id, most] as const] : [];
      }),
    );
    let judged = 0;
    const bad = downloads
      // Not a published edition: it prints what the item was on its day. The same code places the changes in both.
      .filter((d) => d.kind === "docx" && d.name.includes("-interim-"))
      .flatMap((d) => {
        const heads = d.paras.filter((para) => para.heading).map((para) => para.text.trim());
        const itemOf = (h: string) => /^(?:\d+\. )?(?:Minority report:? )?#(\S+) —/.exec(h)?.[1];
        return heads.flatMap((h, at) => {
          const [id, rest] = [itemOf(h), heads.slice(at + 1)];
          // One short of signers is listed with its reasons alone.
          const group = heads
            .slice(0, at)
            .findLast((x) => /^(Recommended proposals|Minority reports|Minority reports waiting for signers)$/.test(x));
          const due = id && group !== "Minority reports waiting for signers" && many.get(id);
          if (!due) return [];
          judged++;
          const end = rest.findIndex((x) => itemOf(x));
          const places = new Set(rest.slice(0, end < 0 ? undefined : end).filter((x) => / · .*(§|\d|new )/.test(x)));
          return places.size >= due ? [] : [`${where(d)} › ${d.name}: #${id} changes ${due} places and names ${places.size}`];
        });
      });
    needs(judged > 0, "printed item that changes several places in one document");
    none(bad);
  },
);

// A proposal decided against is read under "Decided", and no longer stands among those under "All".
rule("27 · what was decided against is listed under Decided and not under All", undefined, () => {
  const hidden = proposals.filter((p) => p.state !== "withdrawn" && leftOut(p));
  needs(hidden.length > 0, "open proposal decided against");
  if (LIVED)
    expect(
      hidden.some((p) => p.parentId !== undefined),
      "an amendment among those left out",
    ).toBe(true);
  none(
    Object.keys(ROLES).flatMap((role) => {
      const under = (name: RegExp) => filters.find((f) => f.role === role && name.test(f.filter))?.ids ?? [];
      expect(
        filters.some((f) => f.role === role && /^All \d+$/.test(f.filter)),
        `All was read as ${role}`,
      ).toBe(true);
      const all = new Set(under(/^All \d+$/));
      const decided = new Set(under(/^Decided \d+$/));
      return hidden.flatMap((p) => [
        ...(all.has(p.id) ? [`${role}: #${p.id} was decided against and is listed under All`] : []),
        ...(against(p) && !decided.has(p.id) ? [`${role}: #${p.id} was decided against and is not under Decided`] : []),
      ]);
    }),
  );
});

// What the saved database was given so that the rules have something to judge: gone from the screens, they would all still pass.
livedIn("26 · the crawl saw what the database holds", undefined, () => {
  const text = (role: Who) =>
    seen
      .filter((s) => s.role === role)
      .map((s) => s.text)
      .join("\n");
  expect(text("chair"), "a placement vote that carried").toMatch(/Only if there is time\s·\scarried/);
  expect(text("chair"), "and one that did not").toMatch(/did not carry/);
  expect(text("admin"), "the admin log").toContain("changed the role of");
  const ranking = dialogs.find((d) => d.title === "Committee ranking")?.body ?? "";
  for (const name of ["Hal Okafor", "Rosa Delgado", "Theo Brandt"]) expect(ranking, "each member's ranking").toContain(name);
  expect(text("chair"), "a shared passage said once by the list's heading").toMatch(/(All|Both) change the same /);
  expect(text("chair"), "one result recorded for two items").toMatch(/Taken together with #(8|E)\b/);
  const report = seen.find((s) => s.role === "chair" && s.screen === "Reports · Report")!;
  const order = report.itemHeadings.flatMap((h) => /^#(\S+) —/.exec(h)?.[1] ?? []).slice(0, 3);
  expect(order, "the order the chair set for the report").toEqual(["5", "B", "1"]);
});

// Every button in sight on the main screens, found by looking: one added later is pressed without a change here. As the chair, who has the
// most of them; the first of each name; not those in a menu or a sheet, nor what follows a write that went through (e2e/hand-on.spec.ts has
// some). On one database only: it takes a minute or two, and the buttons are the same.
livedIn("23 · a button pressed by keyboard never leaves the focus nowhere", undefined, async ({ browser, request }) => {
  test.setTimeout(900_000);
  const open = ids.filter(selectable);
  const inVote = ids.find((id) => voting.has(id));
  const screens = [
    `${SET}/text`,
    SET,
    `${SET}?sel=${open.slice(0, 2).join(",")}`,
    `${SET}/combine`,
    `${SET}/combine?sel=${open.slice(0, 2).join(",")}`,
    `${SET}/reports`,
    ...[open[0], inVote, ids.find((id) => !selectable(id)), ids.find((id) => proposals.find((p) => p.id === id)!.revision > 1)].flatMap(
      (id) => (id ? [`${SET}/p/${id}`] : []),
    ),
  ];
  let pressed = 0;
  const bad = await as(browser, request, "chair", async (page) => {
    // Nothing is written: a write is cut off as a lost connection would.
    await page.route("**/api/**", (r) => (r.request().method() === "GET" ? r.continue() : r.abort("aborted")));
    const lost: string[] = [];
    for (const hash of [...new Set(screens)]) {
      const buttons = page.locator("main button:visible:enabled");
      // Not `go`: it waits for half a second of quiet, and this loads some two hundred pages.
      const fresh = async () => {
        await page.goto("about:blank");
        await page.goto("/" + hash);
        await expect(page.locator("main h1, main h2").first()).toBeAttached();
        await expect(page.locator('[role="status"][aria-label^="Loading"]')).toHaveCount(0);
        await expect(buttons.first()).toBeVisible();
      };
      await go(page, hash);
      // One stands for all that differ by a number: "· 20 unchanged sections ·". An icon has its label.
      const named = async () =>
        (
          await buttons.evaluateAll((els) => els.map((b) => (b.getAttribute("aria-label") ?? b.textContent!).replace(/\s+/g, " ").trim()))
        ).map(plainName);
      // Not an Easter egg: it comes and goes.
      for (const name of new Set((await named()).filter((n) => n && !new RegExp(`^(${EGGS})$`).test(n)))) {
        await fresh();
        // What the Worker is asked for after the page is up brings a few of them.
        await expect
          .poll(async () => (await named()).includes(name), { message: `${hash}: "${name}" is there again`, timeout: 10_000 })
          .toBe(true);
        await buttons.nth((await named()).indexOf(name)).focus();
        await page.keyboard.press("Enter");
        pressed++;
        // Held for a moment, and given two seconds to get there: a press may load something first.
        await page.waitForTimeout(200);
        const nowhere = () => page.evaluate(() => !document.activeElement || document.activeElement === document.body);
        for (let i = 0; i < 18 && (await nowhere()); i++) await page.waitForTimeout(100);
        if (await nowhere()) lost.push(`${hash}: "${name}"`);
      }
    }
    return lost;
  });
  expect(pressed, "buttons pressed").toBeGreaterThan(30);
  none(bad);
});

// The Proposals screen drops an unselectable id from its URL before the badge is read here; the badge's own filter is held by src/App.test.ts.
rule("14 · Combined counts no withdrawn, closed or decided-against proposal", undefined, async ({ browser, request }) => {
  for (const state of LIVED ? ["withdrawn", "closed"] : [])
    expect(
      proposals.some((p) => p.state === state),
      `the fixture has a ${state} proposal`,
    ).toBe(true);
  const eligible = ids.filter(selectable).length;
  const bad = await as(browser, request, "chair", async (page) => {
    await go(page, `${SET}?sel=${ids.join(",")}`);
    const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Combined/ });
    const badge = (await link.locator(".count").allInnerTexts())[0]?.trim() ?? "0"; // no badge when nothing is selected
    await link.click();
    await settle(page);
    const counted = (await page.locator("main").innerText()).match(/(?<!NOT )SELECTED\s+(\d+)/i)?.[1];
    return [
      ...(badge === String(eligible) ? [] : [`the badge counts ${badge}, ${eligible} can be selected`]),
      ...(counted === String(eligible) ? [] : [`Combined counts ${counted}, ${eligible} can be selected`]),
    ];
  });
  none(bad);
});

rule("15 · no link the app shows leads to its Not found screen", undefined, () => {
  const walked = seen.filter((s) => s.from);
  expect(walked.length, "screens the link walk reached").toBeGreaterThan(0);
  // An unknown document id shows the first document instead of saying so: the id is held to the set's own.
  const noDoc = (s: Seen) => {
    const doc = s.screen.match(/\/text\/([^?/]+)/)?.[1];
    return !!doc && !documents.some((d) => d.id === decodeURIComponent(doc));
  };
  none(walked.filter((s) => s.lost || noDoc(s)).map((s) => `${s.role} · ${s.from} links to ${s.screen.slice(5)}, which is not found`));
});

// The fixture is a private instance: the Worker refuses these two the record, and no screen may show them any of it.
rule("16 · someone with no role is shown nothing from the record", undefined, () => {
  const outside = seen.filter((s) => s.role === "stranger" || s.role === "visitor");
  expect(outside.length, "screens crawled with no role").toBeGreaterThan(4);
  for (const s of outside) expect(s.whole.trim(), `${where(s)} shows something`).not.toBe("");
  const kept = new Map([
    [setName, "the set's name"],
    ...documents.map((d) => [d.title, `the title of document ${d.id}`] as const),
    ...proposals.flatMap((p) => [[p.title, `the title of #${p.id}`] as const, [p.author, `the name of #${p.id}'s proposer`] as const]),
  ]);
  none(outside.flatMap((s) => [...kept].filter(([text]) => text && s.whole.includes(text)).map(([, what]) => `${where(s)} shows ${what}`)));
});

// A Markdown download is Markdown; the Word and plain-text ones are for reading, and the zip's report.md is checked as the Markdown it is.
rule("17 · no Markdown markup, front matter or blank code in a downloaded Word or plain-text file", undefined, () => {
  const markup = [/^\s{0,3}#{1,6}\s+\S/, /\*\*[^*\n]+\*\*/, /^---$/, /\[\[[^\]\n]+\]\]/];
  const plain = downloads.filter((d) => d.kind !== "md");
  const edition = (d: Got) => /^Link \S+\/reports\//.test(d.screen);
  expect(
    plain.some((d) => d.screen === "Bylaws" && d.kind === "docx"),
    "the adopted text's Word file was read",
  ).toBe(true);
  for (const kind of ["docx", "txt"])
    expect(
      plain.some((d) => edition(d) && d.kind === kind),
      `a published edition's .${kind} was read`,
    ).toBe(true);
  none(
    plain.flatMap((d) =>
      d.paras.filter((para) => markup.some((re) => re.test(para.text))).map((para) => `${where(d)} › ${d.name}: ${para.text.slice(0, 70)}`),
    ),
  );
});

rule("18 · a downloaded file heads each item as often as the screen it came from", undefined, () => {
  const idOf = /^(?:#{1,6} )?(?:\d+\. )?(?:Minority report:? )?#(\S+) —/;
  const idsOf = (heads: string[]) => heads.flatMap((h) => h.match(idOf)?.[1] ?? []);
  none(
    downloads.flatMap((d) => {
      const screen = idsOf(d.on.itemHeadings);
      const file = idsOf(d.paras.filter((para) => para.heading).map((para) => para.text));
      // The interim record also lists what the screen's package leaves out (held over, waiting for signers): held one way only.
      const all = [...new Set(d.name.includes("-interim-") ? screen : [...screen, ...file])];
      // An edition's Report or Notice with no item on either side was read from nowhere.
      if (!all.length && /^Link \S+\/reports\/.* · (Report|Notice)$/.test(d.screen))
        return [`${where(d)} › ${d.name}: no item heading to compare`];
      return all.flatMap((id) => {
        const [want, got] = [screen, file].map((list) => list.filter((l) => l === id).length);
        return got === want ? [] : [`${where(d)} › ${d.name}: #${id} heads ${got} items, ${want} on the screen`];
      });
    }),
  );
});

// The ones that need a page of their own: 9 leaves a screen and comes back, 11 opens the new-proposal dialog, 2b writes.
livedIn("9 · a filter or search that survives leaving the screen is shown and clearable", undefined, async ({ browser, request }) => {
  const silent = await as(browser, request, "chair", async (page) => {
    const total = await page.locator(".rows > li").count();
    const nav = page.getByRole("navigation", { name: "Main" });
    const narrowings = [
      ["the Awaiting decision filter", () => page.getByRole("button", { name: /^Awaiting decision \d+$/ }).click()],
      ["the search box", () => page.getByRole("searchbox").fill("minutes")],
    ] as const;
    const out: string[] = [];
    for (const [what, narrow] of narrowings) {
      await page.getByRole("button", { name: /^All \d+$/ }).click();
      await page.getByRole("searchbox").fill("");
      await narrow();
      await expect(page.locator(".rows > li")).not.toHaveCount(total);
      await nav.getByRole("link", { name: "Reports" }).click();
      await expect(page.getByRole("radio", { name: "Report", exact: true })).toBeVisible();
      await nav.getByRole("link", { name: "Proposals" }).click();
      await settle(page);
      const rows = await page.locator(".rows > li").count();
      const said = await page
        .locator("main")
        .getByText(/showing \d+ of \d+|\d+ of \d+ proposals|filtered by/i)
        .or(page.getByRole("button", { name: /clear (all |the )?(filters?|search)|show all/i }))
        .count();
      if (rows && rows < total && !said)
        out.push(`${what} still narrows the list to ${rows} of ${total} after coming back, and nothing says so`);
    }
    return out;
  });
  none(silent);
});

livedIn("11 · a new proposal's default title says the action and the section", undefined, async ({ browser, request }) => {
  const titles = await as(browser, request, "chair", async (page) => {
    const out: Record<string, string> = {};
    for (const action of ["Change this section", "Add a new section after it"]) {
      await page.reload();
      await settle(page);
      await page.getByRole("button", { name: "New proposal" }).click();
      await chooseSection(page.locator("dialog[open]").last(), "Sec. 2. Local Chapters");
      await page.getByRole("button", { name: action, exact: true }).click();
      out[action] = await page.getByLabel("Title").inputValue();
    }
    return out;
  });
  expect(titles["Change this section"]).toMatch(/^Change .*§2/);
  none(
    /^(Add|Insert|New)\b.*§2/.test(titles["Add a new section after it"]!)
      ? []
      : [`"Add a new section after it" opens with "${titles["Add a new section after it"]}"`],
  );
});

/** A date followed by a time of day: on the reader's own clock, so the only thing two zones may say differently. */
const TIMED = /\b\d{1,2}\s[A-Z][a-z]{2,3}\s\d{4}(?:,|\sat)\s\d{1,2}:\d{2}\b/g;

// Only Larkspur has a time zone. Its #AD was reworded on 28 December; at the crawl's pinned moment that is today in Los Angeles, and would be
// yesterday on London's own calendar (SPEC §5 Dates).
const larkspur: typeof rule = (title, defect, body) =>
  STATE === STATES["larkspur-closed-2028"] ? rule(title, defect, body) : test.skip(title, () => {});
larkspur(
  "29 · with the instance's time zone set, a page reads the same from Los Angeles and from London, but for times of day",
  undefined,
  async ({ browser, request }) => {
    test.setTimeout(600_000);
    const read = (timezoneId: string) =>
      as(
        browser,
        request,
        "chair",
        async (page) => {
          const screens: Record<string, string> = {};
          const keep = async (screen: string) => {
            await unfold(page);
            screens[screen] = await page.locator("body").innerText();
          };
          await keep("Proposals, All");
          // The closed year's list is where its decisions are read: 2028 has nothing decided and still open, so no "Decided" list.
          const cycle = page.getByRole("combobox", { name: "Cycle" });
          await cycle.selectOption({ label: "2027" });
          await settle(page);
          await keep("Proposals, 2027");
          await cycle.selectOption({ label: "2028 (current)" });
          for (const [screen, hash] of [
            ["Proposal #AC", `${SET}/p/AC`],
            ["Proposal #AD", `${SET}/p/AD`],
            ["Text", `${SET}/text`],
          ] as const) {
            await go(page, hash);
            await keep(screen);
          }
          return screens;
        },
        { timezoneId },
      );
    const west = await read("America/Los_Angeles");
    const east = await read("Europe/London");
    const differ = Object.keys(west).flatMap((screen) => {
      const [a, b] = [west, east].map((screens) => screens[screen]!.replace(TIMED, "").split("\n"));
      const at = Array.from({ length: Math.max(a!.length, b!.length) }).findIndex((_, i) => a![i] !== b![i]);
      return at < 0 ? [] : [`${screen}: Los Angeles reads “${a![at] ?? ""}”, London “${b![at] ?? ""}”`];
    });
    const marks = west["Proposals, All"]!.match(/Wording changed today/g)?.length ?? 0;
    none([...differ, ...(marks === 1 ? [] : [`Proposals, All says “Wording changed today” ${marks} times, not once`])]);
  },
);

// Last of the rules: it writes, and each run starts from a fresh database (retries are off in the config for this reason).
livedIn(
  "2b · a decision and its reconsideration, recorded where the local day differs from the UTC day, carry the same local day",
  undefined,
  async ({ browser, request }) => {
    test.setTimeout(600_000);
    // The Worker's clock is the real one, so pick the zone where the local day differs from the UTC day for the whole test:
    // UTC-12 in the UTC morning (the evening before there), UTC+14 from 11:00 UTC. Neither works across UTC midnight, so wait it out.
    const DAY = 86_400_000;
    if (Date.now() % DAY > DAY - 300_000) await new Promise((r) => setTimeout(r, DAY - (Date.now() % DAY) + 5000));
    const timezoneId = new Date().getUTCHours() < 11 ? "Etc/GMT+12" : "Pacific/Kiritimati";
    const days = await as(
      browser,
      request,
      "chair",
      async (page) => {
        const step = page.locator('[data-step="7"]');
        await step.getByRole("button", { name: "Open the vote" }).click();
        await step.getByRole("button", { name: "Recommended", exact: true }).click();
        await step.getByRole("button", { name: "By consensus" }).click();
        await step.getByRole("button", { name: "Reopen" }).click();
        await step.getByLabel("Why reopen it?").fill("Agreed to look again");
        await step.getByRole("button", { name: "Reopen", exact: true }).click();
        await expect(step.getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
        const rows = page.locator("ol.timeline > li");
        await expect(rows).toHaveCount(3); // the decision, its reopening, and the opened vote
        return (await rows.locator(".meta").allInnerTexts()).map(dayOf).filter((d): d is string => !!d);
      },
      { hash: `${SET}/p/7`, timezoneId, pin: false },
    );
    expect(days.length, "dated rows").toBe(3);
    none(new Set(days).size === 1 ? [] : [`the rows read ${days.join(", ")}`]);
  },
);

rule("28 · where two or more proposals mark one paragraph, each changed place names its proposal", undefined, () => {
  for (const screen of ["Bylaws", "Combined"])
    needs(
      seen.some((s) => s.screen.startsWith(screen) && s.shared > 0),
      `a paragraph two proposals mark on ${screen}`,
    );
  none(seen.flatMap((s) => s.unnamed.map((u) => `${where(s)}: ${u}`)));
});

test("the declared rules failed only for their defects", () => {
  expect(broken).toEqual([]);
});

// Last, so a fault never hides what the rules found: the spec is serial and stops at its first failure.
let listed = false;
test("no page threw, logged an error or was refused by the server", () => {
  listed = true;
  expect.soft(faults).toEqual([]);
  expect(found.join("\n\n"), "rules violated (CRAWL_ALL)").toBe("");
});
test.afterAll(() => {
  if (!listed && found.length) console.log(`rules violated (CRAWL_ALL)\n${found.join("\n\n")}`);
});
