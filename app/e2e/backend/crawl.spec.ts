// The invariant crawl: one pass over every screen as the chair, a member and a nonvoting member on a lived-in instance
// (fixtures/lived-in.sql, loaded by `node e2e/backend/start.mjs --lived-in`; run with `npm run e2e:lived-in`), then one test per
// rule the committee's pages must keep. A rule that fails today is declared with its defect in `rule(...)`: the suite stays green,
// and the day the defect is fixed the test XPASSes loudly and the declaration comes out. Nothing here fixes the app.
//
// A declared rule counts only a `Violation` as its defect: any other error (a selector that moved, a timeout, an empty crawl) is
// recorded and turns the last test red, so a broken test can't hide behind `test.fail`. The file is serial: the first unexpected
// result (a red plain test, or an XPASS) skips the rules after it, 2b included, so fix and re-run to see the rest.
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { chooseSection } from "../helpers";
import { ISSUER } from "./constants.mjs";

test.describe.configure({ mode: "serial" });

const BASE = "http://127.0.0.1:8788"; // the app's port in playwright.lived-in.config.ts
const SET = "#/birthday-party";
const ROLES = { chair: "peg@sim.example", member: "hal@sim.example", nonvoting: "cleo@sim.example" } as const;
type Role = keyof typeof ROLES;

/** The fixture's own "today": a Wednesday evening in Los Angeles, which is already 10 Dec in UTC. */
const FIXTURE_NOW = new Date("2026-12-09T20:00:00-08:00");
const FIXTURE_TZ = "America/Los_Angeles";
const FIXTURE_DAY = "2026-12-09";

const tokenFor = async (request: APIRequestContext, email: string) =>
  (await (await request.get(`${ISSUER}/token?email=${encodeURIComponent(email)}`)).text()).trim();

/** Wait for the screen the last `go` asked for: network quiet, then a beat for Svelte to paint. */
async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(150);
}

/** Move within the already-open app (a hash change, not a reload) and let the screen draw. */
async function go(page: Page, hash: string) {
  if (page.url() === "about:blank") await page.goto("/" + hash);
  else await page.evaluate((h) => void (location.hash = h), hash);
  await settle(page);
}

/** Click a radio-style choice by its label and wait until that radio is the checked one. */
async function pick(page: Page, name: string) {
  await page.locator("label", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }).click();
  await expect(page.getByRole("radio", { name, exact: true })).toBeChecked();
}

/** Run `use` in a fresh signed-in browser context opened on `hash`; the context is always closed. */
async function as<T>(
  browser: Browser,
  request: APIRequestContext,
  role: Role,
  use: (page: Page) => Promise<T>,
  { hash = SET, timezoneId = FIXTURE_TZ, pin = true } = {},
): Promise<T> {
  const context = await browser.newContext({
    baseURL: BASE,
    timezoneId,
    viewport: { width: 1366, height: 900 },
    extraHTTPHeaders: { "cf-access-jwt-assertion": await tokenFor(request, ROLES[role]) },
  });
  try {
    const page = await context.newPage();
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
  role: Role;
  screen: string;
  text: string;
  blocks: string[];
  timelines: Timeline[];
  chip: string;
  headMeta: string;
  wordingHeadings: string[];
};
type DialogSeen = { role: Role; screen: string; title: string; body: string; hasField: boolean; blocks: string[] };
type FilterSeen = { role: Role; filter: string; header: string; rows: number; recommended: number; conflicted: number };
type Proposal = {
  id: string;
  status: string;
  state: string;
  locked: boolean;
  minorityReport?: { for: string };
  statusHistory: { id: string; note?: string; reconsiders?: string }[];
};

const capture = (page: Page, role: Role, screen: string): Promise<Seen> =>
  page.evaluate(
    ([role, screen]) => {
      const main = document.querySelector("main") ?? document.body;
      const shown = (e: Element) => !e.closest("dialog") || !!e.closest("dialog[open]");
      const chipEl = main.querySelector(".head .chip")?.cloneNode(true) as HTMLElement | undefined;
      chipEl?.querySelector(".vote")?.remove();
      return {
        role,
        screen,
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
        headMeta: main.querySelector(".head p.meta")?.textContent ?? "",
        wordingHeadings: [...main.querySelectorAll("section[data-doc-id] .context-head")].map((h) => h.textContent!.trim()),
      };
    },
    [role, screen] as const,
  );

const snapshot = async (request: APIRequestContext) =>
  (await (await request.get("/api/snapshot", { headers: { "cf-access-jwt-assertion": await tokenFor(request, ROLES.chair) } })).json())
    .sets[0] as { proposals: Proposal[]; config: { statuses: { id: string; decided?: boolean }[] } };

async function closeDialogs(page: Page) {
  for (let i = 0; i < 4 && (await page.locator("dialog[open]").count()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
  }
  if (await page.locator("dialog[open]").count())
    await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).click({ timeout: 2000 });
}

/** What the topmost open dialog says: its title, its body without header/footer/buttons, whether it has a field, its lines. */
const readDialog = (page: Page, role: Role, screen: string): Promise<DialogSeen> =>
  page.evaluate(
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
    await closeDialogs(page);
  }
  return out;
}

const DIALOG_OPENERS = [
  /^Correct the count/,
  /^View decided wording/,
  /^View wording/,
  /^Amend$/,
  /^Preview wording$/,
  /^Record as agreed wording$/,
  /^Set status$/,
  /^Declare as minority report$/,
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
              [...document.querySelectorAll("main p")].map((p) => p.textContent!.trim()).find((t) => /^\d+ proposals?\b/.test(t)) ?? "",
            rows: rows.length,
            recommended: rows.filter((r) => [...r.querySelectorAll(".chip")].some((c) => /^Recommended/.test(c.textContent!.trim())))
              .length,
            conflicted: rows.filter((r) => /\b\d+ conflicts?\b/.test(r.innerText)).length,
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
let proposals: Proposal[] = [];
/** The proposals whose vote is open: locked, and not decided. */
let voting = new Set<string>();
let ids: string[] = [];

const SELECTIONS = [["C"], ["C", "B"], ["C", "B", "D"], ["1", "5", "B", "G"], ["4.2", "4.3"], ["5", "5-alt"]];

/** Open Combined for a selection and wait until the screen counts exactly that many selected. */
async function combined(page: Page, sel: string[]) {
  await go(page, `${SET}/combine?sel=${sel.join(",")}`);
  await expect.poll(async () => (await page.locator("main").innerText()).match(/(?<!NOT )SELECTED\s+(\d+)/i)?.[1]).toBe(String(sel.length));
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  const set = await snapshot(request);
  proposals = set.proposals;
  const decided = new Set(set.config.statuses.filter((d) => d.decided).map((d) => d.id));
  voting = new Set(proposals.filter((p) => p.state === "open" && p.locked && !decided.has(p.status)).map((p) => p.id));
  ids = proposals.map((p) => p.id);
  for (const role of Object.keys(ROLES) as Role[]) {
    await as(browser, request, role, async (page) => {
      const take = async (hash: string, screen: string) => {
        await go(page, hash);
        seen.push(await capture(page, role, screen));
      };
      const help = async (screen: string) => {
        await page.getByRole("button", { name: "Help", exact: true }).click();
        await page.locator("dialog[open]").last().waitFor({ state: "visible" });
        dialogs.push(await readDialog(page, role, `${screen} › Help`));
        await closeDialogs(page);
      };

      await take(`${SET}/text`, "Bylaws");
      await help("Bylaws");

      await take(SET, "Proposals");
      filters.push(...(await filterRows(page, role)));
      dialogs.push(...(await openDialogs(page, role, "Proposals", [/^Committee ranking$/, /^Set report order$/, /^New proposal$/])));
      await help("Proposals");

      for (const id of ids) {
        await go(page, `${SET}/p/${id}`);
        await expect(page.locator(".proposal-title .id", { hasText: new RegExp(`^#${id.replace(/\./g, "\\.")}$`) })).toBeVisible();
        for (const view of ["Proposed wording", "Redline"]) {
          await pick(page, view);
          seen.push(await capture(page, role, `Proposal #${id} · ${view}`));
        }
        if (["2", "5", "7", "9", "B", "C", "E", "F"].includes(id)) {
          await pick(page, "Proposed wording");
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
        [`${SET}/reports?sel=1,5`, " with #1, #5 selected"],
      ] as const) {
        await go(page, hash);
        for (const view of ["Report", "Notice", "Full text as amended (unofficial)"]) {
          await pick(page, view);
          await settle(page);
          seen.push(await capture(page, role, `Reports · ${view}${suffix}`));
        }
      }
      dialogs.push(...(await openDialogs(page, role, "Reports", [/^Publish edition/])));
      await help("Reports");

      await take(`${SET}/admin`, "Admin");
      await help("Admin");
    });
  }
});

/** The defect a rule names, and nothing else, makes it fail. */
class Violation extends Error {}
const none = (bad: string[]) => {
  const unique = [...new Set(bad)];
  if (unique.length) throw new Violation(unique.join("\n"));
};

/** Errors a declared rule threw that were not its defect (a moved selector, a timeout, an empty crawl): the last test fails on any. */
const broken: string[] = [];

type Fixtures = { browser: Browser; request: APIRequestContext };
/** A rule that fails today names the defect (one line); give `undefined` once the app is fixed and the declaration goes. */
const rule = (title: string, defect: string | undefined, body: (fx: Fixtures) => Promise<void> | void) =>
  defect
    ? test.fail(`${title} [defect: ${defect}]`, { annotation: { type: "defect", description: defect } }, async ({ browser, request }) => {
        try {
          await body({ browser, request });
        } catch (e) {
          if (!(e instanceof Violation)) broken.push(`${title}: ${String(e).slice(0, 300)}`);
          throw e;
        }
      })
    : test(title, body);

const where = (s: { role: Role; screen: string }) => `${s.role} · ${s.screen}`;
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
const scopeLine = /This notice covers|Illustrated selection|Recommended proposals/;

test("the crawl reached every screen as every role", () => {
  for (const role of Object.keys(ROLES)) {
    const mine = seen.filter((s) => s.role === role).map((s) => s.screen);
    expect(mine.length, role).toBeGreaterThan(ids.length * 2 + 10);
    for (const screen of [
      "Bylaws",
      "Proposals",
      "Admin",
      "Reports · Report",
      "Reports · Notice",
      "Reports · Full text as amended (unofficial)",
    ])
      expect(mine, role).toContain(screen);
    const helps = dialogs.filter((d) => d.role === role && d.screen.endsWith("› Help")).map((d) => d.screen.replace(" › Help", ""));
    expect(helps, `${role}'s Help dialogs`).toEqual(HELP_SCREENS);
  }
  expect(dialogs.length).toBeGreaterThan(30);
});

rule("1 · no Markdown markup in any rendered text", undefined, () => {
  const markup = [/^\s{0,3}#{1,6}\s+\S/m, /\*\*[^*\n]+\*\*/, /^\s*(?:-|•)\s/m];
  const everything = [
    ...seen.map((s) => ({ at: where(s), blocks: s.blocks })),
    ...dialogs.map((d) => ({ at: where(d), blocks: d.blocks })),
  ];
  expect(everything.length).toBeGreaterThan(0);
  none(
    everything.flatMap(({ at, blocks }) => blocks.filter((b) => markup.some((re) => re.test(b))).map((b) => `${at}: ${b.slice(0, 70)}`)),
  );
});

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
  expect(dated, "dated history rows crawled").toBeGreaterThan(20);
  none(bad);
});

rule("3 · the header counts equal the rows under the current filter", undefined, () => {
  const num = (re: RegExp, header: string) => Number(header.match(re)?.[1] ?? 0);
  expect(filters.length).toBeGreaterThan(3 * 4);
  const bad = filters.flatMap((f) => {
    expect(f.header, `${where({ role: f.role, screen: f.filter })} header`).not.toBe("");
    const got = {
      rows: num(/(\d+) proposals?/, f.header) + num(/(\d+) amendments?/, f.header), // amendments are rows too, counted apart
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

test("5 · no open dialog has an empty body, and every opener opens one", () => {
  const empty = dialogs.filter((d) => !d.body && !d.hasField).map((d) => `${where(d)}: "${d.title}"`);
  expect([...empty, ...noDialog.map((o) => `${o}: clicked, no dialog opened`)]).toEqual([]);
});

test("6 · a citation warning shown for a selection is still shown when #C is paired with any other proposal", async ({
  browser,
  request,
}) => {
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
});

rule("6b · a deleted-target citation warning survives a conflict joining the selection", undefined, async ({ browser, request }) => {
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
    if (voting.has(s.screen.match(/^Proposal #(\S+)/)![1]!))
      return s.chip.startsWith("Vote open") ? [] : [`${where(s)}: chip "${s.chip}" but its vote is open`];
    return s.chip.startsWith(latest.head) ? [] : [`${where(s)}: chip "${s.chip}" but the latest history entry says "${latest.head}"`];
  });
  expect(checked, "pages with a History list").toBeGreaterThan(5);
  expect(voting.size, "the fixture has an open vote").toBeGreaterThan(0);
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
  expect(reconsiders, "reconsider rows crawled").toBeGreaterThan(0);
  none(bad);
});

rule("8a · Notice names as Alternatives only proposals still eligible", undefined, () => {
  const notices = seen.filter((s) => s.screen.startsWith("Reports · Notice"));
  expect(notices.length).toBe(6);
  const bad = notices.flatMap((s) => {
    const scopeBlock = s.blocks.find((b) => /^This notice covers/.test(b));
    expect(scopeBlock, `${where(s)} has a "This notice covers" line`).toBeTruthy();
    const scope = idsIn(scopeBlock!);
    return s.blocks
      .filter((b) => /^Alternatives:/.test(b))
      .flatMap((b) => idsIn(b))
      .filter((id) => !scope.includes(id) || proposals.find((p) => p.id === id)?.status === "not-recommended")
      .map((id) => `${where(s)}: Alternatives lists #${id} (${proposals.find((p) => p.id === id)?.status}), scope is ${scope.join(" ")}`);
  });
  none(bad);
});

rule("8b · Notice carries a minority report the Report carries, and the Report carries one for any proposal it covers", undefined, () => {
  const withMinority = proposals.filter((p) => p.minorityReport);
  expect(withMinority.length, "the fixture has a minority report").toBeGreaterThan(0);
  const bad: string[] = [];
  let judged = 0;
  for (const role of Object.keys(ROLES)) {
    const [report, notice] = ["Report", "Notice"].map((v) => seen.find((s) => s.role === role && s.screen === `Reports · ${v}`)!.text);
    for (const p of withMinority.filter((p) => mentions(report!, p.minorityReport!.for))) {
      // A line that says "minority report" and names the minority report or its proposal; a generic hint does not count.
      const carries = (t: string) =>
        t.split("\n").some((l) => /minority report/i.test(l) && (mentions(l, p.id) || mentions(l, p.minorityReport!.for)));
      judged++;
      if (!carries(report!)) bad.push(`${role}: the Report covers #${p.minorityReport!.for} but never shows its minority report #${p.id}`);
      else if (!carries(notice!)) bad.push(`${role}: the Report carries minority report #${p.id}, the Notice does not`);
    }
  }
  expect(judged, "minority reports whose proposal the Report covers").toBeGreaterThan(0);
  none(bad);
});

rule("10 · the plain Proposed wording view names every section it strikes", undefined, () => {
  const struck = plainWording().filter((s) => s.text.includes("Passage removed"));
  expect(struck.length, "pages that strike a passage").toBeGreaterThan(0);
  none(
    struck.flatMap((s) =>
      s.headMeta
        .split(/[·;]/)
        .map(
          (part) =>
            part
              .replace(/ /g, " ")
              .trim()
              .match(/^[IVXLC]+ (Sec\. .+)$/)?.[1],
        )
        .filter(
          (section): section is string =>
            !!section && !s.wordingHeadings.includes(section) && !s.text.includes(`Passage removed: ${section}`),
        )
        .map((section) => `${where(s)}: struck "${section}" is not named in the wording (${s.wordingHeadings.join(" / ")})`),
    ),
  );
});

// The three that need a page of their own: 9 leaves a screen and comes back, 11 opens the new-proposal dialog, 2b writes.
rule("9 · a filter or search that survives leaving the screen is shown and clearable", undefined, async ({ browser, request }) => {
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

rule("11 · a new proposal's default title says the action and the section", undefined, async ({ browser, request }) => {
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

// Last of the rules: it writes, and each run starts from a fresh database (retries are off in the config for this reason).
rule(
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

test("the declared rules failed only for their defects", () => {
  expect(broken).toEqual([]);
});
