// Random sequences of committee actions against the real write handlers (SPEC §5, §9, §19). A step is an action the app's own rules
// (app/core) offer somebody, or one of the `attempt`s below that may be refused; the record is checked after each. A failure shrinks
// to the shortest sequence. PROPERTY_RUNS raises the number of sequences. Every write route, every button of a proposal's page and every
// one of ACTIONS must be taken in each run (`untried`): one that never is fails the test by name.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { OUTCOME_NOTES, outcomeTarget } from "../core/closedYear";
import { amendable, askable, groupOutcomes, sharedOutcomes, stepOf, votedBelow } from "../core/chairStep";
import { isDecided, placementOf, standingDecision } from "../core/decision";
import { freezeEdition, nextEditionSlug, publishableMinority } from "../core/edition";
import { buildFileText, effectiveText, newBaseText, retypable } from "../core/edit/draft";
import { suggestionText } from "../core/edit/proposalSuggestion";
import { refiledSeeds, refiledTitle } from "../core/edit/selection";
import { spliceRange } from "../core/edit/split";
import { applySuggestion } from "../core/edit/suggestionTarget";
import { sha256Hex } from "../core/hash";
import { reportMarkdown } from "../core/interim";
import { splitlines } from "../core/merge/merge";
import { rankGrid, rankingDraft, rankingList, rankingVote } from "../core/ranking";
import { redactSnapshot } from "../core/redact";
import { fingerprint } from "../core/members";
import { declarable, isNoChange } from "../core/minority";
import { agendaOf, lastOfResult, orderedTops, orderToKeep, standingGroup, textOrder, undoable } from "../core/meeting";
import { closeRows, ratifyStatuses } from "../core/newTerm";
import {
  acceptable,
  placeable,
  fileable,
  ideaText,
  onWording,
  type IdeaSummary,
  type PassageList,
  type PassageRecord,
} from "../core/passageIdeas";
import { offersOn, tieOffer, type Offered } from "../core/proposalActions";
import { MAX_TIED, lastTie } from "../core/goesWith";
import { competingChoices, eligibleStatuses, inParent, newestOn, reopensAbove, replacedBy } from "../core/proposalView";
import {
  leftOut,
  notRecommended,
  orderToStore,
  packageItems,
  packageList,
  proposalEntry,
  ratifyFirst,
  reasonsBeforeChange,
  reportBody,
  reportList,
} from "../core/report";
import { competingIds, cycleProposals, isWithdrawn } from "../core/select";
import { mayComment, mayPropose, type Session } from "../core/session";
import type { RationaleView, SetSnapshot, Snapshot, SnapProposal } from "../core/snapshot";
import { text } from "../core/testgen";
import { behindCount, updateAll } from "../core/updateAll";
import { replacements } from "../core/waiting";
import type { Ranking } from "../core/ranking";
import type { RankingsView } from "../core/client";
import type { ReviewConfig, ReviewView } from "../core/review";
// @ts-expect-error: a plain script, shared with start.mjs
import { ADMIN_EMAIL, KEY as SERVER_KEY } from "../e2e/backend/constants.mjs";
import type { AccessClient } from "./access";
import { pruneLog } from "./auditLog";
import { handleRead } from "./read";
import { addMember, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { KEY, ORIGIN, writeKit } from "./testkit";
import { ROUTES } from "./write";
import { canon } from "./writeKit";
import { openTestDb, type TestDb } from "./testdb";
import { mayStillHold, ownWaiting } from "../src/screens/rationaleBox";

if (process.env.PROPERTY_RUNS) fc.configureGlobal({ numRuns: Number(process.env.PROPERTY_RUNS) });

const SET = "birthday-party";
const DOC = "bylaws";
const DAY = "2026-11-17";
// The fixture committee's statuses (texts/birthday-party/config.yml), and a second undecided one: "Set status" is shown only where there is.
const STATUSES = [
  { id: "discussing", label: "Under discussion", applies_to: ["proposal"], default: true },
  { id: "reading", label: "Second reading", applies_to: ["proposal"] },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "not-recommended", label: "Not recommended", applies_to: ["proposal"], decided: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true, roles: ["chair"] },
  { id: "rejected", label: "Rejected", applies_to: ["amendment"], decided: true, roles: ["chair"] },
  { id: "ratify", label: "Ratify", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
];

type Person = { email: string; name: string; role: string; admin?: boolean };
const PEOPLE: Person[] = [
  { email: "chair@example.org", name: "Chair Cole", role: "chair", admin: true },
  { email: "ann@example.org", name: "Ann Ames", role: "member" },
  { email: "bo@example.org", name: "Bo Burns", role: "member" },
  { email: "cy@example.org", name: "Cy Cruz", role: "member" },
  { email: "nia@example.org", name: "Nia North", role: "nonvoting" },
];
const NEWCOMERS = [
  { email: "dee@example.org", name: "Dee Dunn" },
  { email: "eli@example.org", name: "Eli East" },
];

// In-process SQLite only: thousands of writes would take hours under `test:workerd`.
const workerd = process.env.TEST_D1 === "workerd";
let t: TestDb;
/** Reads served from the stored snapshot as a write patched it, and those built again. */
let patched = 0;
let assembled = 0;
/** The version of the last read. Without a write since, the stored body is served as it was, which says nothing about patches. */
let lastRead = 0;
beforeAll(async () => {
  t = await openTestDb();
  vi.spyOn(console, "log").mockImplementation((said: unknown) => {
    if (said === "read: stored snapshot stale, assembled") assembled++; // after every write that does not patch
  });
});
afterAll(() => t.dispose());

let signIns: string[] = [];
const access: AccessClient = {
  read: async () => [...signIns],
  write: async (emails) => void (signIns = [...emails]),
};
const kit = writeKit(() => t.db);
/** The routes that write an admin log row (SPEC §10). A restore goes through `kit.restore`, and the restore command looks for its row. */
const LOGGED =
  /^\/api\/(members|report-order|meeting-order|admin\/(settings|committee-settings|review-settings|import-set|import-document|delete-set|new-term))$/;
/** Of those, the ones that log only a value that changed: whether one did is read from the database itself. */
const BY_VALUE = /^\/api\/(report-order|meeting-order|admin\/(settings|committee-settings|review-settings))$/;
const settingsHeld = async () =>
  canon(
    await Promise.all(
      [
        "SELECT visibility, easter_eggs, organization_json, branding_json, minority_report_json FROM instance_settings",
        "SELECT id, config_json FROM sets ORDER BY id",
        "SELECT enabled, confirmed_host, model, instructions, mode, hourly_limit, person_hourly_limit FROM review_settings",
      ].map(async (sql) => (await t.db.prepare(sql).all<Record<string, unknown>>()).results.map((row) => parsed(row))),
    ),
  );
/** A row with its JSON columns read, so the same value stored in another key order is the same. */
const parsed = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, k.endsWith("_json") && typeof v === "string" ? JSON.parse(v) : v]));
const logRows = async () => (await t.db.prepare("SELECT count(*) AS n FROM audit_log").first<{ n: number }>())!.n;
const unchecked = kit.call;
/** The write routes no command reaches through `kit.call`, each with what runs it instead. */
const ELSEWHERE: Record<string, string> = {
  ...Object.fromEntries(
    [
      "export-start",
      "export-page",
      "export-end",
      "restore-start",
      "restore-chunk",
      "restore-seal",
      "restore-validate",
      "restore-finish",
    ].map((step) => [`admin-${step}`, "the restore command, through kit.archive and kit.restore"]),
  ),
  "admin-restore-cancel": "backupStage.test.ts: it only throws a staged archive away",
  "admin-review-test": "review.test.ts: it asks the endpoint and writes nothing of the record",
};
/**
 * What an offer may do. Several share a route or a button, so each is counted for itself: an offer of anything else does not compile, and
 * one of these that no sequence gets through fails the test.
 */
const ACTIONS = [
  ...["record one result for", "take back the one result for"],
  ...["file a proposal", "amend", "comment on", "take back a comment on", "review"],
  ...["open the vote on", "close the vote on", "reopen", "hold over", "take back the hold on", "fold in", "correct the count on"],
  ...["record recommended on", "record not-recommended on", "record ratify on", "record adopted on", "record rejected on"],
  ...["update", "edit", "retitle", "withdraw", "withdraw, for", "restore", "re-file", "file", "give away", "set", "place", "relate"],
  ...["sign", "change the reservation on", "take a name off", "declare", "undeclare", "report against"],
  ...["go together with", "take out of its group", "join two groups of", "declare out of a group"],
  ...["record wording on", "give a new title to", "change what decides", "record what became of"],
  ...["explain", "say the reason still holds on", "accept an explanation of", "accept a newer explanation of", "decline an explanation of"],
  ...["leave an idea", "reply to idea", "resolve idea", "reopen idea", "edit idea", "file idea", "file for its writer idea"],
  ...["suggest on", "withdraw a suggestion on", "dismiss a suggestion on", "accept a suggestion on", "place and accept a suggestion on"],
  ...["suggest on idea", "withdraw a suggestion on idea", "dismiss a suggestion on idea", "accept a suggestion on idea"],
  ...["place and accept a suggestion on idea", "offer a suggestion on", "record a suggestion on"],
  ...[
    "rank the package",
    "set the report order",
    "set the meeting order",
    "publish the draft",
    "publish the final",
    "publish the supplement",
  ],
  ...["take up", "end the meeting", "move the meeting", "add", "remove", "make", "close the cycle"],
  ...["import a changed text", "import the configuration", "import the set again", "import the set with a changed text", "seed"],
  ...["change the settings", "change the committee settings", "turn machine review on"],
] as const;
type Action = (typeof ACTIONS)[number];
type Label = Action | `${Action} #${string}`;
/** What a label says is done, without what it is done to. */
const actionOf = (label: string) => label.replace(/#.*/, "").trim();
/** What an accepted suggestion must come through for its check in `checkRecord` to say anything. */
const OUTLIVED = "accepted words outlive a later wording";
/** A write that would have made two in one group competing versions, refused for that. */
const TIED_REFUSED = "a tie refuses a write";
/** The commands that send their own requests, by what they count, and what has to have come up. */
const WHOLE = ["restore", "clearRoles", "deleteSet", "updateAll", OUTLIVED, TIED_REFUSED, "create refused"];

/** What took a request: write routes by label, buttons of a proposal's page (`button: …`) and actions (`action: …`). */
const taken = new Set<string>();
/** Every button of a proposal's page `requestsOf` sends something for: all but the two that only open the editor, which `amend` and `suggest` stand for. */
const buttons = new Set<string>();
const routeOf = (path: string) => ROUTES.find((r) => r.path.test(path))?.label ?? path;
const untried = () => [
  ...[...ROUTES.map((r) => r.label).filter((label) => !(label in ELSEWHERE)), ...buttons, ...ACTIONS.map((a) => `action: ${a}`)].filter(
    (what) => !taken.has(what),
  ),
  ...WHOLE.filter((kind) => !ran.has(kind)),
];
// Every request: a change on a logged route writes one row, one that changes nothing none, and nothing else any.
kit.call = async (path, body, as, d) => {
  const [before, held] = [await logRows(), BY_VALUE.test(path) ? await settingsHeld() : undefined];
  // A `clear-set` of a set with no roles ends none.
  const none =
    body["action"] === "clear-set" && !(await t.db.prepare("SELECT 1 AS ok FROM member_roles WHERE set_id = ?").bind(body["set"]).first());
  const res = await unchecked(path, body, as, d);
  if (res.ok) taken.add(routeOf(path));
  let wrote = false;
  if (res.ok && !none && LOGGED.test(path))
    wrote = BY_VALUE.test(path)
      ? held !== (await settingsHeld())
      : body["action"] === "reveal" || ((await res.clone().json()) as { dataVersion?: number | null }).dataVersion !== null;
  expect((await logRows()) - before, `log rows of ${path} ${JSON.stringify(body)} (${res.status})`).toBe(wrote ? 1 : 0);
  return res;
};
// Named, so writes patch the stored snapshot (worker/stored.ts) as they do once deployed.
const deps = () => kit.deps({ access: () => access, engine: "sequences", ...reviewer, background: (work) => void later.push(work) });

/** The machine review's model endpoint: whether it answers, and the reviews an automatic run left to finish. */
let answers = true;
const later: Promise<unknown>[] = [];
const REVIEWS = { baseUrl: "https://llm.example.com/v1", key: "a-key" };
const reviewer = {
  review: REVIEWS,
  outbound: async () =>
    answers
      ? Response.json({ choices: [{ message: { role: "assistant", content: "No problems found." } }] })
      : new Response("no", { status: 500 }),
};

async function addPerson(p: Person) {
  await addMember(t.db, { fingerprint: await fingerprint(p.email, KEY), name: p.name, admin: !!p.admin, roles: { [SET]: p.role } });
}

/** `uncleared`: the closed cycle whose roles are not yet cleared. */
type Model = {
  people: Person[];
  log: string[];
  uncleared?: string;
  /** Who left each idea, by its id. */
  writers: Map<string, string>;
  /** The suggestions accepted onto a proposal that still reads as they left it, each step since. */
  kept: Map<string, { number: number; words: string; rev: number }>;
};

const snapshot = () => assembleSnapshot(t.db);
/** As the screens get it. */
const asServed = (snap: Snapshot): Snapshot => (snap.visibility === "redacted" ? redactSnapshot(snap) : snap);
const read = async (): Promise<SetSnapshot> => (await snapshot()).sets.find((s) => s.id === SET)!;
const whoIs = (p: Person): Session => ({ name: p.name, admin: !!p.admin, roles: { [SET]: p.role } });

/** One thing a screen offers one person: what the button says it does, and the request it sends. */
type Offer = {
  as: string;
  label: Label;
  path: string;
  body: Record<string, unknown>;
  on?: string;
  /** The button of a proposal's page that sends it. */
  button?: string;
  /** The page cannot tell whose it is (a redacted instance), so the Worker may refuse. */
  unsure?: boolean;
};

/** What the extra sequences go for. The same for a whole batch, so that a failure shrinks. */
let wanted: string[] = [];
const isWanted = (o: Pick<Offer, "label"> & Partial<Offer>) =>
  [o.button, o.path && routeOf(o.path), `action: ${actionOf(o.label)}`].some((what) => what && wanted.includes(what)) ||
  // What OUTLIVED begins with.
  (wanted.includes(OUTLIVED) && actionOf(o.label) === "accept a suggestion on");
/** Those that are wanted, or all of them when none is. */
function aimed<T>(all: T[], is: (x: T) => boolean): T[] {
  const sought = all.filter(is);
  return sought.length ? sought : all;
}

/** The offers of one kind: `pick` chooses the kind first, so a button few are shown comes up as often as one on every proposal. */
function ofOneKind(all: Offer[], pick: number): Offer[] {
  const offers = aimed(all, isWanted);
  const kinds = [...new Set(offers.map((o) => actionOf(o.label)))];
  const kind = kinds[pick % kinds.length];
  return offers.filter((o) => actionOf(o.label) === kind);
}

/** A small edit of a document: one sentence added after, or in place of, one of its sentences. */
function reword(base: string, at: number, replace: boolean): string {
  const lines = base.replace(/\n+$/, "").split("\n");
  const sentences = lines.flatMap((l, i) => (l.endsWith(".") && !l.startsWith("#") ? [i] : []));
  const added = `The chair shall call vote ${at % 7}.`;
  const i = sentences.length ? sentences[at % sentences.length]! : undefined;
  if (i === undefined) lines.push(...(lines.join("") ? ["", added] : [added]));
  else if (replace && lines[i] !== added) lines[i] = added;
  else lines.splice(i + 1, 0, added);
  return `${lines.filter((l, i) => i > 0 || l !== "").join("\n")}\n`;
}

/** `from`: the wording typed over, the adopted or parent text unless given. */
async function draft(set: SetSnapshot, parent: SnapProposal | undefined, at: number, replace: boolean, from?: string) {
  const base = newBaseText(set, parent, DOC);
  return {
    set: SET,
    title: `Change ${at}`,
    sections: at % 2 ? [{ heading: "Justification", text: "It reads better." }] : [],
    changes: [{ doc: DOC, baseSha: await sha256Hex(base), text: reword(from ?? base, at, replace) }],
    ...(parent && { parent: parent.number }),
  };
}

async function fileOffers(model: Model, set: SetSnapshot, at: number, replace: boolean): Promise<Offer[]> {
  const body = await draft(set, undefined, at, replace);
  return model.people
    .filter((p) => mayPropose(whoIs(p), SET))
    .map((p) => ({ as: p.email, label: "file a proposal", path: "/api/propose", body }));
}

/** Something `p` amends, at any depth, is no longer open: its record stays as it is (SPEC §5). */
const gone = (set: SetSnapshot, p: SnapProposal): boolean => {
  const above = set.proposals.find((q) => q.id === p.parentId);
  return !!above && (above.state !== "open" || gone(set, above));
};

/** "Amend" (Proposal.svelte): anyone who may propose, on an item `amendable` allows. */
async function amendOffers(model: Model, set: SetSnapshot, at: number, replace: boolean): Promise<Offer[]> {
  const offers: Offer[] = [];
  for (const parent of set.proposals.filter((p) => amendable(set, p))) {
    const body = await draft(set, parent, at, replace);
    for (const p of model.people.filter((p) => mayPropose(whoIs(p), SET)))
      offers.push({ as: p.email, label: `amend #${parent.id}`, path: "/api/propose", body, on: parent.id });
  }
  return offers;
}

function commentOffers(model: Model, set: SetSnapshot): Offer[] {
  return model.people
    .filter((p) => mayComment(whoIs(p), SET))
    .flatMap((who) =>
      set.proposals
        .filter((p) => p.state === "open")
        .map((p) => ({
          as: who.email,
          label: `comment on #${p.id}`,
          path: "/api/comment",
          body: { set: SET, number: p.number, body: `Looks right to me, take ${model.log.length}.` },
        })),
    );
}

/** The chair's step (NoteChair.svelte), as each person sees it on each proposal. */
function stepOffers(model: Model, set: SetSnapshot): Offer[] {
  return model.people.flatMap((who) =>
    set.proposals.flatMap((p) => {
      const step = stepOf(set, p, who.role);
      const at = { set: SET, date: DAY };
      const offer = (label: Label, body: Record<string, unknown>, path = "/api/status"): Offer => ({
        as: who.email,
        label: `${label} #${p.id}`,
        path,
        body: { ...at, ...body },
        on: p.id,
      });
      const about = { number: p.number };
      const record = (outcomes: Array<{ id: string }>) =>
        outcomes.map((o) =>
          offer(`record ${o.id} on` as Label, {
            ...about,
            event: "status",
            status: o.id,
            expectedRev: p.revision,
            ...(p.number % 2 ? { withoutObjection: true } : { tally: { yes: 3, no: 1, abstain: 0 } }),
          }),
        );
      const hold = () => offer("hold over", { to: "2027-01-05", note: "Next meeting." }, `/api/proposal/${p.number}/hold-over`);
      if (step.kind === "closed") {
        const reopens = step.reopens.map((r) => r.decision);
        const open = offer("open the vote on", {
          ...about,
          event: "consider",
          expectedRev: p.revision,
          ...(reopens.length && { note: `To take up #${p.id}.` }),
          reopens,
        });
        const already = stepOf(set, p, who.role, true);
        return [open, hold(), ...(!reopens.length && already.kind === "open" ? record(already.outcomes) : [])];
      }
      if (step.kind === "open")
        return [
          ...record(step.outcomes),
          ...(step.chair ? [hold(), offer("close the vote on", { ...about, event: "return_to_drafting", note: "Not yet." })] : []),
        ];
      if (step.kind !== "decided") return [];
      return [
        offer("reopen", {
          ...about,
          event: "status",
          reconsidersEventId: Number(step.standing.id),
          note: "Take it again.",
          reopens: reopensAbove(set, p).map((r) => r.decision),
        }),
        ...(step.fold ? [offer("fold in", { expectedRev: p.revision }, `/api/proposal/${p.number}/fold`)] : []),
      ];
    }),
  );
}

/** Chair's People screen: add, remove, change role. */
function peopleOffers(model: Model): Offer[] {
  const chair = model.people.find((p) => p.role === "chair")!;
  const send = (label: Label, body: Record<string, unknown>): Offer => ({ as: chair.email, label, path: "/api/members", body });
  const others = model.people.filter((p) => p !== chair);
  return [
    ...NEWCOMERS.filter((n) => !model.people.some((p) => p.email === n.email)).map((n) =>
      send(`add #${n.name}`, { action: "add", email: n.email, name: n.name, set: SET, role: "member" }),
    ),
    ...others.map((p) => send(`remove #${p.name}`, { action: "remove", email: p.email, set: SET })),
    ...others.flatMap((p) =>
      ["member", "alternate", "nonvoting"]
        .filter((r) => r !== p.role)
        .map((role) => send(`make #${p.name} ${role}`, { action: "set-role", email: p.email, set: SET, role })),
    ),
  ];
}

/** Rules that hold after every step, whatever was done. */
async function checkRecord(model: Model) {
  const snap = await snapshot();
  const set = snap.sets.find((s) => s.id === SET)!;
  const where = () => model.log.join("\n");
  for (const { slug } of set.editions) await ask(model, by(model, model.log.length), `/api/editions/${SET}/${slug}`);
  // An idea is its writer's, whoever files it.
  for (const i of await ideasOf(model, by(model, model.log.length)))
    expect(i.author, `idea ${i.ideaId.slice(-2)} is shown as another's\n${where()}`).toBe(model.writers.get(i.ideaId));
  // An accepted suggestion reads as reworded only once its words are gone.
  for (const [id, { number, words, rev }] of model.kept) {
    const p = set.proposals.find((x) => x.number === number);
    if (!p || !effectiveText(set, p, DOC).includes(words)) model.kept.delete(id);
    else {
      const s = (await passage(model, by(model, model.log.length), { number })).suggestions.find((x) => x.suggestionId === id);
      expect(s, `an accepted suggestion on #${p.id} is gone\n${where()}`).toBeDefined();
      expect(s!.rewordedRev, `a suggestion on #${p.id} whose words all stand reads as reworded\n${where()}`).toBeUndefined();
      if ((p.wordingRevision ?? 0) > rev) count(OUTLIVED);
    }
  }
  /** The report in the full record. */
  const full = reportMarkdown(snap, set, new Date(`${DAY}T12:00:00Z`), { today: DAY });
  // Under a recommended item, the amendments to it still to be decided.
  const underItem = (id: string) => full.split(/^#{2,3} /m).find((part) => part.startsWith(`#${id} —`)) ?? "";
  for (const p of packageList(set).filter((p) => !p.parentId))
    for (const c of set.proposals.filter(
      (c) => c.parentId === p.id && c.state === "open" && !isWithdrawn(c) && !isDecided(set, c) && !inParent(set, c),
    ))
      expect(underItem(p.id), `the full record does not say that #${c.id} waits under #${p.id}\n${where()}`).toMatch(
        new RegExp(`not yet decided: .*#${c.id.replaceAll(".", "\\.")}(?![\\w-]|\\.\\w)`),
      );
  // It holds what everybody wrote on this cycle's proposals.
  for (const p of cycleProposals(set, set.config.cycle))
    for (const c of p.comments.filter((c) => c.body))
      expect(full.includes(c.body), `the full record leaves out a comment on #${p.id}: ${c.body}\n${where()}`).toBe(true);
  const order = (set.config["agenda_order"] ?? []) as string[];
  expect(new Set(order).size, `the meeting order names a proposal twice\n${where()}`).toBe(order.length);
  // Goes with (SPEC §5): a group is two to twenty filed top-level proposals, no declared report and no two competing versions among them,
  // and each names the same others.
  const groups = await t.db
    .prepare(
      "SELECT set_id, group_id, count(*) AS n FROM proposals WHERE group_id IS NOT NULL GROUP BY set_id, group_id HAVING count(*) < 2 OR count(*) > ?",
    )
    .bind(MAX_TIED)
    .all();
  expect(groups.results, `a group of one, or of too many\n${where()}`).toEqual([]);
  for (const p of set.proposals.filter((p) => p.goesWith)) {
    const together = [p.id, ...p.goesWith!].sort();
    expect(p.parentId, `#${p.id}, an amendment, goes with others\n${where()}`).toBeUndefined();
    expect(p.minorityReport, `#${p.id}, a minority report, goes with others\n${where()}`).toBeUndefined();
    expect(
      competingIds(set.proposals, p).filter((id) => together.includes(id)),
      `#${p.id} goes with a competing version\n${where()}`,
    ).toEqual([]);
    for (const id of p.goesWith!) {
      const other = set.proposals.find((x) => x.id === id)!;
      expect([other.id, ...(other.goesWith ?? [])].sort(), `#${id} and #${p.id} do not name the same ones\n${where()}`).toEqual(together);
    }
  }
  // One result for several is the same result on each, names the others, and is never an amendment's.
  for (const p of set.proposals)
    for (const e of p.statusHistory.filter((x) => x.together)) {
      const others = e.together!.with.map((id) =>
        set.proposals.find((x) => x.id === id)?.statusHistory.find((x) => x.together?.group === e.together!.group),
      );
      const resultOf = (x: typeof e | undefined) => [x?.status, x?.date, x?.by, x?.tally, x?.consensus];
      expect(p.parentId, `#${p.id}, an amendment, is decided with others\n${where()}`).toBeUndefined();
      expect(others.length, `#${p.id} is decided together with nothing\n${where()}`).toBeGreaterThan(0);
      for (const same of others) expect(resultOf(same), `#${p.id}'s result is not its group's\n${where()}`).toEqual(resultOf(e));
    }
  // What the app serves: one person a step, in turn, so every role reads it over a run.
  const reader = model.people[model.log.length % model.people.length]!;
  const before = assembled;
  const served = (await handleRead(new Request(`${ORIGIN}/api/snapshot`, { headers: { "x-email": reader.email } }), deps()))!;
  expect(served.status, `${reader.name} cannot read the record\n${where()}`).toBe(200);
  const body = await served.text();
  if (assembled === before && snap.revision > lastRead) patched++;
  lastRead = snap.revision;
  // The stored snapshot, patched by this step's write or built again, says what a fresh one does (SPEC §7).
  const { generatedAt } = JSON.parse(body) as { generatedAt: string };
  expect(JSON.parse(body), `the served record is not what is stored\n${where()}`).toEqual(
    JSON.parse(JSON.stringify({ ...asServed(snap), generatedAt })),
  );
  for (const json of [JSON.stringify(snap), body])
    expect(json.match(/[\w.]+@example\.org/g), `raw address in the snapshot\n${where()}`).toBeNull();
  // Commenting and amending do not move an item, so only the chair's step counts.
  const movable = new Set(stepOffers(model, set).map((o) => o.on));
  for (const p of set.proposals.filter((p) => p.state === "open")) {
    // Under a closed proposal the record stays as it is: nothing to move, but its wording is still checked.
    if (!gone(set, p)) {
      // Waiting on something below: that one must offer the move.
      const waits = !!votedBelow(set, p) || model.people.some((w) => stepOf(set, p, w.role).kind === "first");
      const page = () =>
        !!p.behind &&
        model.people.some((w) => {
          const offers = offersOn(snap, set, p, whoIs(w), null);
          return offers.has("update") || offers.has("edit") || offers.has("withdraw");
        });
      expect(movable.has(p.id) || waits || page(), `no one can move open #${p.id}\n${where()}`).toBe(true);
    }
    // Only what gets printed: an amendment outside the Notice can take its parent's change back, and reads as nothing against the text.
    if (p.parentId && !packageList(set).includes(p)) continue;
    const entry = proposalEntry(set, p, { verifyWording: true });
    expect(
      entry.passages.length > 0 || !!entry.wordingProblem || !!p.behind || isNoChange(p),
      `#${p.id} shows no wording and no reason\n${where()}`,
    ).toBe(true);
  }
  const unique = (ids: string[], what: string) => expect(ids, `${what} lists one twice\n${where()}`).toEqual([...new Set(ids)]);
  const reported = reportList(set).map((p) => p.id);
  const noticed = packageList(set).map((p) => p.id);
  const declined = notRecommended(set).map((x) => x.p.id);
  const open = set.proposals.filter((p) => p.state === "open" && !p.parentId && !isWithdrawn(p)).map((p) => p.id);
  unique(reported, "Report");
  expect([...reported].sort(), `the Report does not list every open proposal\n${where()}`).toEqual(open.sort());
  unique(noticed, "Notice");
  unique([...noticed, ...declined], "Notice and the not-recommended list");
  // A recommendation is in the Notice, or the app says why not: the text already holds it, or something above it is gone.
  const out = leftOut(set);
  const accounted = new Set([...noticed, ...out.adopted.map((p) => p.id), ...out.withParent.map((x) => x.p.id)]);
  for (const p of set.proposals.filter((p) => p.state === "open" && !p.parentId && !isWithdrawn(p) && isDecided(set, p)))
    // Unless a placement vote took it out of the report.
    if (set.config.statuses.find((s) => s.id === p.status)?.in_package && placementOf(set, p)?.placement !== "cut")
      expect([...accounted], `recommended #${p.id} is in neither the Notice nor what it leaves out\n${where()}`).toContain(p.id);
  const final = freezeEdition(snap, {
    set: SET,
    expectedRevision: snap.revision,
    slug: "final-2027",
    title: "Final",
    designation: "final",
    date: DAY,
    today: DAY,
    notes: "",
    composite: { included: false, reason: "Not needed." },
  });
  if (final.ok) {
    // After the package, the minority reports that answer it.
    const minority = publishableMinority(snap, set, new Set(noticed)).map((p) => p.id);
    unique([...noticed, ...minority], "Notice and the minority reports");
    expect(final.payload.proposals.map((p) => p.id).sort(), `Final does not list what the Notice does\n${where()}`).toEqual(
      [...noticed, ...minority].sort(),
    );
  }
}

/** How often each command was done, was refused, or had nothing to do. */
const ran = new Map<string, number>();
const count = (kind: string) => ran.set(kind, (ran.get(kind) ?? 0) + 1);

/** What the Worker answers someone who turns out not to be the author, the declarer or a signer. */
const UNSURE = /"(forbidden|has-signers|stale-report|suggestion-elsewhere)"/;

async function send(model: Model, kind: string, offers: Offer[], pick: number): Promise<Record<string, unknown> | undefined> {
  if (!offers.length) return void count(`${kind}: nothing to do`);
  const among = aimed(offers, isWanted);
  const o = among[pick % among.length]!;
  model.log.push(`${o.as.split("@")[0]}: ${o.label}`);
  const before = o.path.endsWith("/fold") ? await read() : undefined;
  const folding = before?.proposals.find((p) => p.id === o.on);
  const res = await kit.call(o.path, o.body, o.as, deps());
  const answer = await res.text();
  await Promise.all(later.splice(0));
  // SPEC §5: Fold in may answer `409 fold-conflict` when the adopted text moved under both, the proposal still behind.
  if (res.ok) for (const what of [o.button, `action: ${actionOf(o.label)}`]) if (what) taken.add(what);
  const conflict =
    !!before?.proposals.find((p) => p.id === folding?.parentId)?.behind && res.status === 409 && answer.includes('"fold-conflict"');
  const refused = !!o.unsure && UNSURE.test(answer);
  expect(res.ok || conflict || refused, `offered but refused ${res.status} ${answer}\n${model.log.join("\n")}`).toBe(true);
  count(conflict ? "fold-conflict" : refused ? `${kind} refused` : kind);
  if (kind === "people") {
    const body = o.body as { action: string; email: string; name?: string; role?: string };
    if (body.action === "add") model.people.push({ email: body.email, name: body.name!, role: body.role! });
    else if (body.action === "remove") model.people = model.people.filter((p) => p.email !== body.email);
    else model.people = model.people.map((p) => (p.email === body.email ? { ...p, role: body.role! } : p));
  }
  await checkRecord(model);
  return res.ok ? (JSON.parse(answer) as Record<string, unknown>) : undefined;
}

class Command implements fc.AsyncCommand<Model, TestDb> {
  constructor(
    readonly kind: string,
    readonly args: number[],
    readonly act: (model: Model) => Promise<unknown>,
  ) {}
  check = () => true;
  run = async (model: Model) => void (await this.act(model));
  toString = () => `${this.kind}(${this.args.join(",")})`;
}

const chairEmail = PEOPLE[0]!.email;

const file = (pick: number, at: number, replace: boolean) =>
  new Command("file", [pick, at, +replace], async (m) => send(m, "file", await fileOffers(m, await read(), at, replace), pick));
const amend = (pick: number, at: number, replace: boolean) =>
  new Command("amend", [pick, at, +replace], async (m) => send(m, "amend", await amendOffers(m, await read(), at, replace), pick));
/** A proposal filed with its reason, its wording then changed by the committee and recommended: the reason is older than the words. */
const revised = (at: number) =>
  new Command("revised", [at], async (m) => {
    const chair = m.people.find((p) => p.role === "chair")!;
    const filing = (await fileOffers(m, await read(), at * 2 + 1, false)).filter((o) => o.as === chair.email);
    const filed = await send(m, "file", filing, 0);
    const set = await read();
    const p = set.proposals.find((x) => x.id === filed?.["id"])!;
    const { changes } = await draft(set, undefined, at * 2 + 2, false);
    const agreed = { set: SET, changes, expectedRev: p.revision, date: DAY };
    await send(m, "agree", [onProposal(chair, "record wording on", p, "agree", agreed)], 0);
    const steps = stepOffers(m, await read()).filter((o) => o.as === chair.email && o.label === `record recommended on #${p.id}`);
    await send(m, "step", steps, 0);
  });
const comment = (pick: number) => new Command("comment", [pick], async (m) => send(m, "comment", commentOffers(m, await read()), pick));
const step = (pick: number) => new Command("step", [pick], async (m) => send(m, "step", stepOffers(m, await read()), pick));
const people = (pick: number) => new Command("people", [pick], (m) => send(m, "people", peopleOffers(m), pick));

/** The adopted text is imported again (Admin), changed: every open proposal is then behind it. */
const adopt = (at: number, replace: boolean) =>
  new Command("adopt", [at, +replace], async (m) => {
    const doc = (await read()).documents[0]!;
    const body = { set: SET, doc: DOC, expectedSha: doc.base.sha, text: reword(doc.base.text, at, replace) };
    await send(m, "adopt", [{ as: chairEmail, label: "import a changed text", path: "/api/admin/import-document", body }], 0);
  });

/** The committee settings a form was filled from, sent back so that a save over newer ones is refused. */
const committeeRead = ({ cycle, convention, committee_rules }: SetSnapshot["config"]) => ({
  cycle,
  ...(convention !== undefined && { convention }),
  ...(committee_rules !== undefined && { committee_rules }),
});

/** NewTerm.svelte offers one of two things: close the cycle, or, once closed, clear its roles. */
const newTerm = (flip: number) =>
  new Command("newTerm", [flip], async (m) => {
    if (m.uncleared) return clearRoles(m, m.uncleared);
    const snap = await snapshot();
    const set = snap.sets[0]!;
    const rows = closeRows(set).map((r, i) => {
      const noChange = set.proposals.some((p) => p.number === r.number && isNoChange(p));
      const carry = r.group !== "amendment" && !noChange && (r.suggested.kind === "carry") !== !!((flip >> (i % 30)) & 1);
      return { number: r.number, outcome: carry ? "carry" : "close" };
    });
    const c = set.config;
    const body = {
      set: SET,
      expectedDataVersion: snap.revision,
      expected: committeeRead(c),
      cycle: String(Number(c.cycle) + 1),
      convention: null,
      rows: rows.map((r) => {
        const passed = set.proposals.find((p) => p.number === r.number)?.passedFirst !== undefined;
        // "It passed the first of the two votes it needs" (NewTerm.svelte): ticked for some carried rows, kept once ticked.
        const ratify = r.outcome === "carry" && (passed || !!((flip >> ((r.number % 15) + 15)) & 1));
        const status = ratifyStatuses(set)[0]?.id;
        return ratify && status ? { ...r, ratifyStatus: status } : r;
      }),
      date: DAY,
    };
    const done = await send(m, "newTerm", [{ as: chairEmail, label: "close the cycle", path: "/api/admin/new-term", body }], 0);
    m.uncleared = (done!["receipt"] as { id: string }).id;
  });

/** A request of the admin's that must be taken. */
async function must(m: Model, path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await kit.call(path, { set: SET, ...body }, chairEmail, deps());
  const said = await res.text();
  expect(res.ok, `${path} ${String(body["action"] ?? "")} refused ${res.status} ${said}\n${m.log.join("\n")}`).toBe(true);
  return JSON.parse(said) as Record<string, unknown>;
}
/** The same committee, once its roles are cleared: one with no roles has nothing to offer. */
async function seat(m: Model) {
  for (const p of m.people)
    await must(
      m,
      "/api/members",
      p.email === chairEmail
        ? { action: "set-role", email: p.email, role: p.role }
        : { action: "add", email: p.email, name: p.name, role: p.role },
    );
}

/** Clears the roles and seats the same committee again, as one step. */
async function clearRoles(m: Model, transition: string) {
  m.log.push("chair: clear the roles and seat the committee again");
  await must(m, "/api/members", { action: "clear-set", expectedDataVersion: (await snapshot()).revision, transition });
  await seat(m);
  m.uncleared = undefined;
  count("clearRoles");
  await checkRecord(m);
}

/** A backup without what restoring is bound to change. */
const stable = (a: Record<string, unknown>) => {
  const { data_version, updated_at, ...settings } = a["instanceSettings"] as Record<string, unknown>;
  // An unfiled idea and a numbered proposal come back in another order; every other table keeps its own.
  const proposals = (a["proposals"] as { id: string }[]).toSorted((x, y) => (x.id < y.id ? -1 : 1));
  // The log grows by the restore itself, which the restore command looks at.
  return { ...a, proposals, instanceSettings: settings, auditLog: 0 };
};

/** Back up, restore into a fresh database, and the record reads the same. The run goes on from the restored one. */
const restore = () =>
  new Command("restore", [], async (m) => {
    m.log.push("chair: back up and restore");
    const before = (await snapshot()).sets;
    const archive = await kit.archive(chairEmail, deps());
    await t.reset();
    // A fresh instance has one admin and no committee.
    await addMember(t.db, { fingerprint: await fingerprint(chairEmail, KEY), name: PEOPLE[0]!.name, admin: true });
    const res = await kit.restore(archive, chairEmail, deps(), true);
    expect(res.status, `restore refused ${res.status} ${res.status === 201 ? "" : await res.text()}\n${m.log.join("\n")}`).toBe(201);
    expect((await snapshot()).sets, `the restored record differs\n${m.log.join("\n")}`).toEqual(before);
    // Members, roles and private rows are not in the snapshot: a second backup holds them.
    const second = await kit.archive(chairEmail, deps());
    expect(stable(second), `the second backup differs\n${m.log.join("\n")}`).toEqual(stable(archive));
    expect(second["auditLog"]).toEqual([...(archive["auditLog"] as object[]), expect.objectContaining({ action: "restore" })]);
    // The daily sweep takes a row older than the period, which a restore can bring, and no row of this run.
    const held = await logRows();
    await t.db
      .prepare(
        "INSERT INTO audit_log (uid, at, actor_id, actor_name, action) VALUES (?, '2000-01-01T00:00:00.000Z', 1, 'Long Ago', 'settings')",
      )
      .bind(crypto.randomUUID())
      .run();
    await pruneLog(t.db, Date.parse(`${DAY}T00:00:00Z`), 180);
    expect(await logRows(), `the sweep kept an old row or dropped a new one\n${m.log.join("\n")}`).toBe(held);
    count("restore");
    await checkRecord(m);
  });

/**
 * Anyone tries these on anything, offered or not: a refusal is fine, a crash or a broken record is not. `page` holds what is offered.
 */
const attempt = (
  kind: string,
  pick: number,
  request: (set: SetSnapshot, p: SnapProposal) => Promise<[string, Record<string, unknown>]>,
  on: (p: SnapProposal) => boolean = () => true,
) =>
  new Command(kind, [pick], async (m) => {
    const set = await read();
    const among = set.proposals.filter(on);
    if (!among.length) return count(`${kind}: nothing to do`);
    const p = among[pick % among.length]!;
    // Mostly the chair or its author, so enough attempts get through to matter.
    const author = m.people.find((w) => w.name === p.author) ?? m.people[0]!;
    const who = [author, m.people[0]!, author, m.people[(pick >> 8) % m.people.length]!][(pick >> 4) % 4]!;
    const [action, body] = await request(set, p);
    m.log.push(`${who.email.split("@")[0]}: try ${kind} #${p.id}`);
    const res = await kit.call(`/api/proposal/${p.number}/${action}`, { set: SET, ...body }, who.email, deps());
    const said = res.ok ? "" : await res.text();
    expect(res.status, `${kind} failed ${said}\n${m.log.join("\n")}`).toBeLessThan(500);
    count(res.ok ? kind : `${kind} refused`);
    if (said.includes('"goes-with"')) count(TIED_REFUSED);
    await checkRecord(m);
  });

const withdraw = (pick: number) =>
  attempt("withdraw", pick, async (_, p) => ["withdraw", { expectedRev: p.revision, action: "withdraw", note: "Not now.", date: DAY }]);
const bringBack = (pick: number) =>
  attempt("bringBack", pick, async (_, p) => ["withdraw", { expectedRev: p.revision, action: "restore", date: DAY }], isWithdrawn);
// Update, or the retype of one in conflict: offered on a proposal that is behind.
const update = (pick: number) =>
  attempt(
    "update",
    pick,
    async (_, p) => ["rebase", { expectedRev: p.revision }],
    (p) => p.behind?.result === "rebased" || retypable(p),
  );
const edit = (pick: number, at: number, replace: boolean) =>
  attempt("edit", pick, async (set, p) => {
    const parent = set.proposals.find((q) => q.id === p.parentId);
    const { title, sections, changes } = await draft(set, parent, at, replace);
    return ["edit", { title, sections, changes, expectedRev: p.revision }];
  });

/** One that goes with others names one of them as a competing version, by the chair's sheet or the author's edit: never taken. */
const relateTied = (pick: number) =>
  attempt(
    "relate a tied one",
    pick,
    async (_, p) => ["alternatives", { expectedRev: p.revision, alternatives: [p.goesWith![0]!] }],
    (p) => !!p.goesWith,
  );
const editTied = (pick: number, at: number, replace: boolean) =>
  attempt(
    "edit a tied one",
    pick,
    async (set, p) => {
      const { title, sections, changes } = await draft(set, undefined, at, replace);
      return ["edit", { title, sections, changes, alternatives: [p.goesWith![0]!], expectedRev: p.revision }];
    },
    (p) => !!p.goesWith,
  );

/** What the Worker answers `who` on one of its own read routes: always readable to someone with a role here. */
async function ask<T>(model: Model, who: Person, path: string): Promise<T> {
  const res = (await handleRead(new Request(`${ORIGIN}${path}`, { headers: { "x-email": who.email } }), deps()))!;
  const said = await res.text();
  expect(res.status, `${who.name} cannot read ${path}: ${said}\n${model.log.join("\n")}`).toBe(200);
  return JSON.parse(said) as T;
}
const passage = (m: Model, who: Person, of: { number: number } | { ideaId: string }) =>
  ask<PassageRecord>(m, who, `/api/passage-ideas?set=${SET}&${"number" in of ? `number=${of.number}` : `idea=${of.ideaId}`}`);
const ideasOf = async (m: Model, who: Person) =>
  (await ask<PassageList>(m, who, `/api/passage-ideas?set=${SET}&doc=${DOC}`)).ideas as IdeaSummary[];
const onProposal = (as: Person, label: Label, p: SnapProposal, path: string, body: Record<string, unknown>): Offer => ({
  as: as.email,
  label: `${label} #${p.id}`,
  path: `/api/proposal/${p.number}/${path}`,
  body,
  on: p.id,
});
const by = (m: Model, pick: number) => m.people[pick % m.people.length]!;
const chairOf = (m: Model) => m.people.find((p) => p.role === "chair")!;
/** Ids as the browser makes them, numbered so that a sequence runs the same again. */
let made = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
/** The lines of `wording` that hold a sentence. */
const sentencesOf = (wording: string) =>
  wording.split("\n").flatMap((line, i) => (line.trim() && !line.startsWith("#") && line.endsWith(".") ? [i] : []));

/** An idea in the margin of the adopted text: a question, wording, or both. */
const idea = (pick: number, at: number, replace: boolean) =>
  new Command("idea", [pick, at, +replace], async (m) => {
    const doc = (await read()).documents[0]!.base;
    const lines = sentencesOf(doc.text);
    if (!lines.length) return count("idea: nothing to do");
    const start = lines[at % lines.length]!;
    const kind = (pick >> 4) % 3;
    const body = {
      set: SET,
      ideaId: uuid(),
      anchor: { docId: DOC, sha: doc.sha, start, end: start + 1 },
      title: `Idea ${at}`,
      ...(kind !== 0 && { question: "Why so?" }),
      ...(kind !== 1 && { draft: { sections: [], changes: [{ doc: DOC, baseSha: doc.sha, text: reword(doc.text, at, replace) }] } }),
    };
    m.writers.set(body.ideaId, by(m, pick).name);
    await send(m, "idea", [{ as: by(m, pick).email, label: "leave an idea", path: "/api/passage-ideas", body }], 0);
  });

/** What the Worker says this person may do with an idea (`PassageRecord`), it must accept. */
const ideaStep = (pick: number, at: number, replace: boolean) =>
  new Command("ideaStep", [pick, at, +replace], async (m) => {
    const ideas = await ideasOf(m, by(m, pick));
    if (!ideas.length) return count("ideaStep: nothing to do");
    const snap = await snapshot();
    const doc = snap.sets[0]!.documents[0]!.base;
    const changes = [{ doc: DOC, baseSha: doc.sha, text: reword(doc.text, at, replace) }];
    const offers: Offer[] = [];
    // One idea, or all of them while something is wanted.
    for (const { ideaId } of wanted.length ? ideas : [ideas[(pick >> 4) % ideas.length]!])
      for (const who of m.people) {
        const rec = await passage(m, who, { ideaId });
        const own = rec.idea!;
        const offer = (
          label: "reply to" | "reopen" | "resolve" | "edit" | "file" | "file for its writer",
          action: string,
          body: Record<string, unknown>,
        ) =>
          offers.push({
            as: who.email,
            label: `${label} idea #${ideaId.slice(-2)}`,
            path: `/api/passage-ideas/${ideaId}/${action}`,
            body: { set: SET, ...body },
          });
        offer("reply to", "reply", { replyId: uuid(), body: "I agree." });
        if (rec.canResolve) offer(own.resolvedAt ? "reopen" : "resolve", "resolve", { resolved: !own.resolvedAt });
        if (rec.canEdit && !own.filed) offer("edit", "edit", { title: own.title, sections: [], changes, expectedRev: own.revision });
        if (fileable(rec, own, () => doc.sha))
          offer(rec.filedUnderFiler ? "file for its writer" : "file", "file", {
            expectedRev: own.revision,
            expectedVisibility: snap.visibility,
          });
      }
    await send(m, "ideaStep", ofOneKind(offers, pick >> 8), pick >> 12);
  });

/** Where wording can be suggested, with the document as that page shows it: a proposal's page, and an idea's, filed or not. */
type Target = {
  of: { number: number } | { ideaId: string };
  name: `#${string}` | `idea #${string}`;
  p?: SnapProposal;
  wording: (rec: PassageRecord) => string;
};
async function targetsOf(m: Model, set: SetSnapshot): Promise<Target[]> {
  const adopted = set.documents[0]!.base.text;
  return [
    ...set.proposals.map((p) => ({
      of: { number: p.number },
      name: `#${p.id}` as const,
      p,
      wording: (rec: PassageRecord) => suggestionText(set, p, DOC, rec.pendingDraft),
    })),
    ...(await ideasOf(m, chairOf(m))).map(({ ideaId, filed }) => ({
      of: { ideaId },
      name: `idea #${filed ? "filed" : "unfiled"}` as const,
      wording: (rec: PassageRecord) => ideaText(rec, DOC, adopted),
    })),
  ];
}

/** The revision a screen left open may have read: the one that stands, or one before it that only related competing versions since. */
const readAt = (rec: PassageRecord, pick: number): number => ((pick >> 5) % 2 ? rec.wordingFrom : rec.revision);

/** A replacement for one sentence of the wording of a proposal or an idea. */
const suggest = (pick: number, at: number) =>
  new Command("suggest", [pick, at], async (m) => {
    const who = by(m, pick);
    const among = (await targetsOf(m, await read())).filter(({ p }) => !p || p.state === "open");
    if (!among.length) return count("suggest: nothing to do");
    const target = among[(pick >> 4) % among.length]!;
    const rec = await passage(m, who, target.of);
    const wording = target.wording(rec);
    const lines = sentencesOf(wording);
    if (!rec.canSuggest || !lines.length) return count("suggest: nothing to do");
    const start = lines[at % lines.length]!;
    const body = {
      set: SET,
      target: target.of,
      suggestionId: uuid(),
      sourceRev: readAt(rec, pick),
      range: { docId: DOC, sha: await sha256Hex(wording), start, end: start + 1 },
      replacement: `The board votes ${made}.`,
    };
    const kind = target.p ? "suggest" : `suggest on ${target.name}`;
    await send(m, kind, [{ as: who.email, label: `suggest on ${target.name}`, path: "/api/wording-suggestions", body }], 0);
  });

/** Accept, dismiss, take back or offer as an amendment a suggestion, or record it as agreed: as the Worker and the page's rules say this person may. */
const suggestionStep = (pick: number) =>
  new Command("suggestionStep", [pick], async (m) => {
    const snap = await snapshot();
    const set = snap.sets[0]!;
    const offers: Offer[] = [];
    for (const { of, name, p, wording: wordingFor } of await targetsOf(m, set))
      for (const who of m.people) {
        const rec = await passage(m, who, of);
        const wording = wordingFor(rec);
        // NoteSuggestions.svelte and "Open in preview": an unanswered one, or one that was declined, on the wording that stands.
        // Neither is on an idea's page.
        for (const s of rec.suggestions.filter((s) => !s.offeredId && (s.disposition === "open" || s.disposition === "dismissed"))) {
          if (!p) break;
          const next = onWording(rec, s) ? applySuggestion(wording, s.range, s.replacement)?.nextText : undefined;
          if (next === undefined || next === wording) continue;
          const body = { set: SET, title: `Suggested ${s.suggestionId.slice(-2)}`, sections: [] };
          if (mayPropose(whoIs(who), SET) && askable(set, p))
            offers.push({
              as: who.email,
              label: `offer a suggestion on #${p.id} as an amendment`,
              path: "/api/propose",
              body: {
                ...body,
                parent: p.number,
                changes: [{ doc: DOC, baseSha: await sha256Hex(wording), text: next }],
                suggestionOffer: { suggestionId: s.suggestionId, expectedRev: readAt(rec, pick), range: s.range },
              },
              on: p.id,
            });
          if (s.disposition === "open" && !p.behind && offersOn(snap, set, p, whoIs(who), rec).has("record")) {
            const baseSha = await sha256Hex(newBaseText(set, set.proposals.find((q) => q.id === p.parentId), DOC)); // prettier-ignore
            const agreed = {
              changes: [{ doc: DOC, baseSha, text: next }],
              expectedRev: readAt(rec, pick),
              suggestionId: s.suggestionId,
              date: DAY,
            };
            offers.push(onProposal(who, "record a suggestion on", p, "agree", { set: SET, ...agreed }));
          }
        }
        for (const s of rec.suggestions.filter((s) => s.disposition === "open" && !s.offeredId)) {
          const offer = (label: "withdraw" | "dismiss" | "accept" | "place and accept", action: string, body: Record<string, unknown>) =>
            offers.push({
              as: who.email,
              label: `${label} a suggestion on ${name}`,
              path: `/api/wording-suggestions/${s.suggestionId}/${action}`,
              body: { set: SET, ...body },
            });
          if (s.mine) offer("withdraw", "withdraw", {});
          if (rec.canDismiss) offer("dismiss", "review", { action: "dismiss", expectedRev: readAt(rec, pick) });
          if (acceptable(rec, s)) offer("accept", "review", { action: "accept", expectedRev: readAt(rec, pick) });
          // "Review": the reader places it on a passage of the wording as it now reads.
          const lines = sentencesOf(wording);
          if (placeable(rec) && lines.length) {
            // Half the time where it was written, which is where it mostly still belongs; anywhere else the Worker may refuse.
            const start = (pick >> 7) % 2 && lines.includes(s.range.start) ? s.range.start : lines[pick % lines.length]!;
            const reviewedRange = { docId: DOC, sha: await sha256Hex(wording), start, end: start + 1 };
            offer("place and accept", "review", { action: "accept", expectedRev: readAt(rec, pick), reviewedRange });
            offers.at(-1)!.unsure = true; // only where it was made (core/edit/suggestionPlace.ts)
          }
        }
      }
    const at0 = m.log.length;
    // The kind of answer first, or the ones everybody may give would crowd out Accept.
    const done = await send(m, "suggestionStep", ofOneKind(offers, pick), pick >> 3);
    const [, onto] = /accept a suggestion on #(\S+)$/.exec(m.log[at0] ?? "") ?? [];
    if (done && onto) {
      const { number } = set.proposals.find((p) => p.id === onto)!;
      const { revision, suggestions } = await passage(m, chairOf(m), { number });
      for (const s of suggestions.filter((s) => s.disposition === "accepted" && s.appliedRev === revision))
        m.kept.set(s.suggestionId, { number, words: s.replacement, rev: revision });
      // Half the time, or while that is what is wanted, its author goes on writing elsewhere, over the wording as it now stands.
      const after = await snapshot();
      const p = after.sets[0]!.proposals.find((x) => x.number === number)!;
      const author = m.people.find((w) => w.name === p.author);
      if (
        ((pick >> 9) % 2 || wanted.includes(OUTLIVED)) &&
        author &&
        !votedBelow(after.sets[0]!, p) &&
        offersOn(after, after.sets[0]!, p, whoIs(author), null).has("edit")
      ) {
        const parent = after.sets[0]!.proposals.find((q) => q.id === p.parentId);
        const { title, sections, changes } = await draft(after.sets[0]!, parent, pick % 40, false, effectiveText(after.sets[0]!, p, DOC));
        const body = { set: SET, title, sections, changes, expectedRev: p.revision };
        await send(m, "edit", [onProposal(author, "edit", p, "edit", body)], 0);
      }
    }
    if (m.log.length > at0) count(`suggestion: ${m.log[at0]!.replace(/^.*?: | ?#[\w.-]+/g, "").trim()}`);
  });

/** Publish what the Reports screen would let the chair publish, and read it back. */
const publish = (pick: number) =>
  new Command("publish", [pick], async (m) => {
    const snap = await snapshot();
    const set = snap.sets[0]!;
    const open = (["draft", "final", "supplement"] as const).filter((d) => nextEditionSlug(set, d));
    const among = aimed(open, (d) => isWanted({ label: `publish the ${d}` }));
    const designation = among[pick % among.length]!;
    const slug = nextEditionSlug(set, designation)!;
    const composite = (pick >> 4) % 2 ? { included: true as const } : { included: false as const, reason: "Not needed." };
    const input = {
      set: SET,
      expectedRevision: snap.revision,
      slug,
      title: `The ${designation}`,
      designation,
      date: DAY,
      today: DAY,
      composite,
    };
    const frozen = freezeEdition(snap, input);
    if (!frozen.ok) return count("publish: not ready");
    await send(
      m,
      `publish ${designation}`,
      [{ as: chairEmail, label: `publish the ${designation} #${slug}`, path: "/api/editions", body: input }],
      0,
    );
    const kept = await ask<typeof frozen.payload>(m, by(m, pick), `/api/editions/${SET}/${slug}`);
    expect(
      kept.proposals.map((p) => [p.id, p.revision]),
      `${slug} does not hold what was published\n${m.log.join("\n")}`,
    ).toEqual(frozen.payload.proposals.map((p) => [p.id, p.revision]));
  });

/** What each button of a proposal's page sends (Proposal.svelte and its sheets). `at` and `replace` choose the wording typed. */
async function requestsOf(
  m: Model,
  snap: Snapshot,
  p: SnapProposal,
  who: Person,
  pick: number,
  at: number,
  replace: boolean,
): Promise<Offer[]> {
  const set = snap.sets[0]!;
  const seen = await passage(m, who, { number: p.number });
  const parent = set.proposals.find((q) => q.id === p.parentId);
  // Half the time over the wording as it stands, which keeps what was accepted into it.
  const typed = () => draft(set, parent, at, replace, pick % 2 ? effectiveText(set, p, DOC) : undefined);
  const report = p.minorityReport;
  const standing = standingDecision(set, p);
  const signature = { for: report?.for, rev: p.revision };
  const post = (label: Label, path: string, body: Record<string, unknown>) => [onProposal(who, label, p, path, { set: SET, ...body })];
  const requests: Record<Offered, () => Offer[] | Promise<Offer[]>> = {
    update: () => post("update", "rebase", { expectedRev: p.revision }),
    sign: () => post("sign", "minority-report", { action: "sign", ...signature, was: null }),
    "change-reservation": () => {
      const was = report!.signers.find((s) => s.name === who.name)!.note ?? null;
      return post("change the reservation on", "minority-report", { action: "sign", ...signature, note: `Not clause ${at}.`, was });
    },
    unsign: () => post("take a name off", "minority-report", { action: "unsign" }),
    undeclare: () => post("undeclare", "minority-report", { action: "undeclare" }),
    declare: () => {
      const among = declarable(set, p);
      const label = p.goesWith ? "declare out of a group" : "declare";
      const answered = among[pick % among.length]!.id;
      return post(label, "minority-report", { action: "declare", for: answered, rev: p.revision, seen: lastTie(p) });
    },
    answer: () => {
      const body = { title: `Against ${p.id}`, sections: [{ heading: "Justification", text: "Keep it." }], changes: [], minorityFor: p.id };
      return [{ as: who.email, label: `report against #${p.id}, no change`, path: "/api/propose", body: { set: SET, ...body } }];
    },
    assign: async () => {
      const { results } = await t.db
        .prepare(
          "SELECT m.id FROM members m JOIN member_roles r ON r.fingerprint = m.fingerprint WHERE r.role IN ('member', 'chair') ORDER BY m.id",
        )
        .all<{ id: number }>();
      return post("give away", "assign", { to: results[pick % results.length]!.id, date: DAY });
    },
    amend: () => [], // its own command
    refile: async () => {
      const body = { ...(await draft(set, undefined, at, replace)), refiledFrom: p.number };
      return [{ as: who.email, label: `re-file #${p.id}`, path: "/api/propose", body }];
    },
    record: async () => {
      const { changes } = await typed();
      if (changes[0]!.text === effectiveText(set, p, DOC)) return []; // nothing typed that it does not say already
      return post("record wording on", "agree", { changes, expectedRev: p.revision, date: DAY });
    },
    try: () => [], // writes nothing
    "file-alone": async () => {
      const seeds = p.behind?.result === "conflict" ? [] : refiledSeeds(set, p, DOC);
      if (!seeds.length) return []; // the page shows no button then
      const base = newBaseText(set, undefined, DOC);
      const lines = seeds.toReversed().reduce((all, s) => spliceRange(all, s.start, s.end, s.text!), splitlines(base));
      const body = {
        set: SET,
        title: refiledTitle(set, p) || `Alone ${at}`,
        sections: p.body,
        changes: [{ doc: DOC, baseSha: await sha256Hex(base), text: buildFileText(base, lines) }],
      };
      return body.changes[0]!.text === base ? [] : [{ as: who.email, label: `file #${p.id} by itself`, path: "/api/propose", body }];
    },
    edit: async () => {
      const { title, sections, changes } = await typed();
      if (!votedBelow(set, p)) return post("edit", "edit", { title, sections, changes, expectedRev: p.revision });
      // An open vote below leaves only the title and explanation to change (Editor.svelte).
      const same = [{ ...changes[0]!, text: effectiveText(set, p, DOC) }];
      return post("retitle", "edit", { title, sections, changes: same, expectedRev: p.revision });
    },
    status: () => {
      const other = eligibleStatuses(set, p, who.role).eligible.find((s) => s.id !== p.status)!;
      return [
        {
          as: who.email,
          label: `set #${p.id} ${other.id}`,
          path: "/api/status",
          body: { set: SET, number: p.number, event: "status", status: other.id, date: DAY },
        },
      ];
    },
    place: () =>
      post("place", "placement", {
        date: DAY,
        decision: Number(standing!.id),
        expectedRev: p.revision,
        expected: Number(p.placementHistory?.filter((e) => e.decision === standing!.id).at(-1)?.id ?? 0),
        question: "Move it.",
        placement: ["primary", "reserve", "cut"][pick % 3],
        carried: at % 3 > 0,
        tally: { yes: 3, no: 1, abstain: 0 },
      }),
    tie: () => tieOffers(snap, p, who),
    relate: () => {
      const among = competingChoices(set, p, p.alternatives);
      const { id } = among[pick % among.length]!;
      const alternatives = p.alternatives.includes(id) ? p.alternatives.filter((x) => x !== id) : [...p.alternatives, id];
      return post(`relate #${id} to`, "alternatives", { expectedRev: p.revision, alternatives });
    },
    title: () => post("give a new title to", "title", { expectedRev: p.revision, title: `Title ${at}` }),
    // Every third time it is taken away.
    condition: () =>
      post("change what decides", "condition", { expectedRev: p.revision, condition: at % 3 ? `Only if #${at} passes` : "" }),
    outcome: () => {
      const body = { set: SET, number: p.number, event: outcomeTarget(set, p)!.event, note: OUTCOME_NOTES[pick % 5]!, date: DAY };
      return [{ as: who.email, label: `record what became of #${p.id}`, path: "/api/admin/outcome", body }];
    },
    withdraw: () => {
      const among = [undefined, ...replacements(set, p)];
      const other = among[at % among.length];
      const body = { expectedRev: p.revision, action: "withdraw", note: "Not now.", date: DAY };
      return other
        ? post(`withdraw, for #${other.id},`, "withdraw", { ...body, replacedBy: other.id })
        : post("withdraw", "withdraw", body);
    },
    restore: () => post("restore", "withdraw", { expectedRev: p.revision, action: "restore", note: "Again.", date: DAY }),
  };
  // Whose proposal or signature it is cannot be told there, so the page offers these to everyone (`isAuthor`, `signatureOf`).
  for (const what of Object.keys(requests)) if (what !== "amend" && what !== "try") buttons.add(`button: ${what}`);
  const personal: Offered[] = ["update", "edit", "withdraw", "restore", "undeclare", "unsign", "sign", "file-alone", "tie"];
  const unsure = (what: Offered) => snap.visibility === "redacted" && personal.includes(what);
  const all = [...offersOn(snap, set, p, whoIs(who), seen)].map(async (what) =>
    (await requests[what]()).map((o) => ({ ...o, button: `button: ${what}`, unsure: unsure(what) })),
  );
  return (await Promise.all(all)).flat();
}

/** Everything the Goes with sheet of `p` offers `who` (SPEC §5). */
function tieOffers(snap: Snapshot, p: SnapProposal, who: Person): Offer[] {
  const { leave, choices } = tieOffer(snap, snap.sets[0]!, p, whoIs(who));
  const post = (label: Label, body: Record<string, unknown>) => onProposal(who, label, p, "goes-with", { set: SET, ...body });
  return [
    ...choices.map((q) =>
      post(p.goesWith && q.goesWith ? `join two groups of #${q.id} and` : `go together with #${q.id}, from`, {
        add: q.id,
        seen: Math.max(lastTie(p), lastTie(q)),
      }),
    ),
    ...(leave ? [post("take out of its group", { remove: true, seen: lastTie(p) })] : []),
  ];
}

/**
 * Proposals tied and taken apart as often as filed ones need it, for the writes a group bears on. A join needs two groups standing, which
 * chance seldom leaves: while it is wanted, the chair makes both and joins them here, where there are proposals enough.
 */
const together = (pick: number) =>
  new Command("together", [pick], async (m) => {
    const joining = wanted.includes("action: join two groups of");
    for (let turn = 0; turn < (joining ? 3 : 1); turn++) {
      const snap = asServed(await snapshot());
      const who = joining || pick % 4 ? chairOf(m) : by(m, pick >> 2);
      const { proposals } = snap.sets[0]!;
      let offers = proposals.flatMap((p) => tieOffers(snap, p, who));
      if (joining) {
        const alone = new Set<unknown>(proposals.filter((p) => !p.goesWith).map((p) => p.id));
        const joins = offers.filter((o) => actionOf(o.label) === "join two groups of");
        const pairs = offers.filter((o) => alone.has(o.on) && alone.has(o.body["add"]));
        offers = joins.length ? joins : pairs.length ? pairs : offers;
      }
      // A redacted instance offers the authors' buttons to everyone who may propose.
      const unsure = snap.visibility === "redacted";
      await send(
        m,
        "together",
        ofOneKind(offers, pick >> 4).map((o) => ({ ...o, unsure })),
        pick >> 8,
      );
      // Joined, or nothing to offer.
      if (offers.every((o) => actionOf(o.label) === "join two groups of")) break;
    }
  });

/** Any button of a proposal's page, pressed by someone who is shown it. */
const page = (pick: number, at: number, replace: boolean) =>
  new Command("page", [pick, at, +replace], async (m) => {
    const snap = asServed(await snapshot());
    // Half the time somebody who wrote one of them: the author's own buttons are shown to nobody else. Everybody while something is wanted.
    const wrote = m.people.filter((w) => snap.sets[0]!.proposals.some((p) => p.author === w.name));
    const who = pick % 2 && wrote.length ? wrote[(pick >> 1) % wrote.length]! : by(m, pick >> 1);
    const offers: Offer[] = [];
    for (const p of snap.sets[0]!.proposals)
      for (const w of wanted.length ? m.people : [who]) offers.push(...(await requestsOf(m, snap, p, w, pick >> 4, at, replace)));
    const at0 = m.log.length;
    const done = await send(m, "page", ofOneKind(offers, pick >> 8), pick >> 12);
    // A replacement named is the one the page then shows.
    const [, other, id] = /: withdraw, for #(\S+), #(\S+)$/.exec(m.log.at(-1)!) ?? [];
    if (done && m.log.length > at0 && other) {
      const set = await read();
      const withdrawn = set.proposals.find((p) => p.id === id)!;
      expect(replacedBy(set, withdrawn)?.id, `the replacement of #${id} is not shown\n${m.log.join("\n")}`).toBe(other);
    }
    if (m.log.length > at0) count(`page: ${m.log[at0]!.replace(/^.*?: | ?#[\w.-]+/g, "").trim()}`);
  });

/** On the chair's step: a corrected count, and the last hold taken back. */
const chairs = (pick: number) =>
  new Command("chairs", [pick], async (m) => {
    const set = await read();
    const chair = chairOf(m);
    const offers: Offer[] = [];
    for (const p of set.proposals) {
      const post = (label: Label, path: string, body: Record<string, unknown>) =>
        offers.push(onProposal(chair, label, p, path, { set: SET, date: DAY, ...body }));
      const step = stepOf(set, p, "chair");
      if (step.kind === "decided" && step.count)
        post("correct the count on", "correction", {
          corrects: Number(step.standing.id),
          expected: Number(step.standing.corrections?.at(-1)?.id ?? 0),
          reason: "Miscounted.",
          source: "The minutes",
          tally: { ...step.count, yes: step.count.yes + 1 },
        });
      // The meeting bar's Undo, had this been the last thing recorded from it.
      const last = Number(p.stateHistory.findLast((e) => e.event === "held-over")?.id);
      const undo = last && undoable(set, { since: 0, items: [], cur: null, last });
      if (undo && undo.hold) post("take back the hold on", "hold-over/undo", { event: Number(undo.hold) });
    }
    await send(m, "chairs", offers, pick);
  });

/**
 * An explanation for the Report, supplied by anyone and accepted or declined by the chair, as the Worker says each may; or the chair
 * saying that a reason written before the wording changed still holds (rationaleBox.ts `mayStillHold`).
 */
const rationale = (pick: number) =>
  new Command("rationale", [pick], async (m) => {
    const set = await read();
    const offers: Offer[] = [];
    const before = new Set(reasonsBeforeChange(set).map((p) => p.id));
    for (const who of [by(m, pick), chairOf(m)])
      for (const p of set.proposals) {
        const view = await ask<RationaleView>(m, who, `/api/report-rationales?set=${SET}&number=${p.number}`);
        const at = { set: SET, decision: Number(view.decision), revision: view.revision };
        if (view.canSubmit)
          for (const heading of view.headings) {
            const explain = (label: Label, text: string) =>
              offers.push(onProposal(who, label, p, "rationale", { ...at, heading, expected: Number(view.current[heading]), text }));
            explain("explain", "It is clearer.");
            const printed = reportBody(set, p).find((x) => x.heading === heading)?.text;
            const waiting = ownWaiting(view.rationales, heading, who.name);
            if (printed && mayStillHold(view.canAccept, waiting, before.has(p.id))) explain("say the reason still holds on", printed);
          }
        if (view.canAccept)
          for (const x of view.rationales.filter((x) => x.state === "pending")) {
            offers.push(
              onProposal(who, before.has(p.id) ? "accept a newer explanation of" : "accept an explanation of", p, "rationale/accept", {
                ...at,
                id: Number(x.id),
              }),
            );
            offers.push(onProposal(who, "decline an explanation of", p, "rationale/decline", { ...at, id: Number(x.id) }));
          }
      }
    const at0 = m.log.length;
    await send(m, "rationale", ofOneKind(offers, pick >> 4), pick >> 8);
    const [, did, id] = /: (.*) #(\S+)$/.exec(m.log[at0] ?? "") ?? [];
    if (did) count(`rationale: ${did}`);
    if (did === "accept a newer explanation of")
      expect(
        reasonsBeforeChange(await read()).map((p) => p.id),
        `#${id} is still listed as explained before its wording changed\n${m.log.join("\n")}`,
      ).not.toContain(id);
  });

const takeBackComment = (pick: number) =>
  new Command("takeBackComment", [pick], async (m) => {
    const offers = (await read()).proposals.flatMap((p) =>
      p.comments
        .filter((c) => c.id !== undefined && !c.withdrawnAt)
        .flatMap((c) =>
          m.people
            .filter((w) => w.name === c.by)
            .map((w) => ({
              as: w.email,
              label: `take back a comment on #${p.id}` as const,
              path: "/api/comment/withdraw",
              body: { set: SET, id: c.id },
            })),
        ),
    );
    await send(m, "takeBackComment", offers, pick);
  });

/** "Record as agreed wording" (Proposal.svelte). */
const agreed = (pick: number, at: number, replace: boolean) =>
  attempt("agree", pick, async (set, p) => {
    const { changes } = await draft(
      set,
      set.proposals.find((q) => q.id === p.parentId),
      at,
      replace,
    );
    return ["agree", { changes, expectedRev: p.revision, date: DAY }];
  });

/** Admin's Settings: who may read the instance, and whether minority reports are allowed. */
const settings = (pick: number) =>
  new Command("settings", [pick], async (m) => {
    const body = {
      visibility: ["private", "redacted", "public"][pick % 3],
      confirmOpen: true,
      minorityReport: { allowed: (pick >> 4) % 3 > 0, minSigners: 1 },
      organization: { name: "Mini Party", ...(pick % 2 && { timeZone: "America/Los_Angeles" }) },
    };
    await send(m, "settings", [{ as: chairEmail, label: "change the settings", path: "/api/admin/settings", body }], 0);
  });

/** A list in an order `pick` chooses. */
const shuffled = <T>(list: T[], pick: number): T[] =>
  list
    .map((x, i) => ({ x, key: ((pick >> (i % 20)) * 31 + i * 17) % 101 }))
    .sort((a, b) => a.key - b.key)
    .map(({ x }) => x);

/** A voter's own ranking of the package (Ranking.svelte), some of it left out, read back as the committee sees it. */
const rank = (pick: number) =>
  new Command("rank", [pick], async (m) => {
    const items = packageItems(await read()).map((p) => p.id);
    const voters = m.people.filter((p) => mayPropose(whoIs(p), SET));
    if (!items.length) return count("rank: nothing to do");
    const who = voters[pick % voters.length]!;
    const view = () => ask<RankingsView>(m, who, `/api/rankings?set=${SET}`);
    const { mine } = await view();
    const vote = rankingVote(shuffled(rankingDraft(items, rankingList(mine)), pick >> 4));
    await send(m, "rank", [{ as: who.email, label: "rank the package", path: "/api/rankings", body: { set: SET, ...vote } }], 0);
    const after = await view();
    expect(after.mine, `the ranking is not what was sent\n${m.log.join("\n")}`).toEqual(vote);
    const column = after.rankings.findIndex((r) => r.name === who.name);
    const places = new Map(rankGrid(items, after.rankings).map((r) => [r.id, r.ranks[column]]));
    expect(
      vote.order.map((id) => places.get(id)),
      `the grid does not place the package as ranked\n${m.log.join("\n")}`,
    ).toEqual(vote.order.map((_, i) => i + 1));
  });

/** "Set report order" (ReportOrder.svelte), by hand or by the committee's ranking: the package then reads in that order. */
const reportOrder = (pick: number) =>
  new Command("reportOrder", [pick], async (m) => {
    const set = await read();
    const items = packageItems(set);
    if (!items.length) return count("reportOrder: nothing to do");
    const chair = chairOf(m);
    const { rankings } = await ask<{ rankings: Ranking[] }>(m, chair, `/api/rankings?set=${SET}`);
    const ids =
      pick % 3
        ? shuffled(items, pick >> 2).map((p) => p.id)
        : rankGrid(
            items.map((p) => p.id),
            rankings,
          ).map((r) => r.id);
    const order = ratifyFirst(items, ids);
    const stored = Array.isArray(set.config.report_order) ? (set.config.report_order as string[]) : null;
    const body = { set: SET, expected: stored, order: orderToStore(set, order, stored) };
    await send(m, "reportOrder", [{ as: chair.email, label: "set the report order", path: "/api/report-order", body }], 0);
    expect(
      packageItems(await read()).map((p) => p.id),
      `the package is not in the order set\n${m.log.join("\n")}`,
    ).toEqual(order);
  });
/** Ticked in the meeting's list, one result for all of them; then, in every other run, the bar's one Undo. */
const several = (pick: number) =>
  new Command("several", [pick], async (m) => {
    const set = await read();
    const open = set.proposals.filter((p) => groupOutcomes(set, p).length);
    if (open.length < 2) return count("several: nothing to do");
    const items = shuffled(open, pick >> 3).slice(0, 2 + (pick % 2));
    const outcomes = sharedOutcomes(set, items);
    if (!outcomes.length) return count("several: nothing in common");
    const { id: status } = outcomes[(pick >> 1) % outcomes.length]!;
    const chair = chairOf(m).email;
    const ids = items.map((p) => p.id);
    const manner = pick % 2 ? { consensus: true } : { tally: { yes: 3, no: 1, abstain: 0 } };
    const asked = items.map((p) => ({ number: p.number, expectedRev: p.revision, last: newestOn(p) }));
    const body = { set: SET, items: asked, status, date: DAY, ...manner };
    await send(m, "several", [{ as: chair, label: `record one result for #${ids.join()}`, path: "/api/status-group", body }], 0);
    const said = () => m.log.join("\n");
    const after = await read();
    const entry = standingDecision(
      after,
      after.proposals.find((p) => p.id === ids[0])!,
    )!;
    expect(standingGroup(after, entry), `the result is not one for all that were ticked\n${said()}`).toEqual(ids);
    if ((pick >> 2) % 2) return;
    const undo = undoable(after, { since: 0, items: ids, cur: null, last: lastOfResult(after, entry) });
    expect(undo?.group?.items, `Undo does not reach the whole result\n${said()}`).toEqual(ids);
    const back = { set: SET, group: Number(undo!.group!.id), date: DAY };
    const label: Label = `take back the one result for #${ids.join()}`;
    await send(m, "several", [{ as: chair, label, path: "/api/status-group/undo", body: back }], 0);
    const now = await read();
    for (const id of ids)
      expect(
        isDecided(
          now,
          now.proposals.find((p) => p.id === id)!,
        ),
        `#${id} still decided\n${said()}`,
      ).toBe(false);
  });
/** The sheet "Meeting order": what is still to decide as the chair has it, or back to the text's. */
const meetingOrder = (pick: number) =>
  new Command("meetingOrder", [pick], async (m) => {
    const [set, day] = [await read(), DAY];
    const tops = orderedTops(set, day).map((x) => x.id);
    if (!tops.length) return count("meetingOrder: nothing to do");
    const before = agendaOf(set, day);
    const order = pick % 4 ? shuffled(tops, pick >> 2) : textOrder(set, tops, day);
    const stored = Array.isArray(set.config["agenda_order"]) ? (set.config["agenda_order"] as string[]) : null;
    const body = { set: SET, expected: stored, order: orderToKeep(set, order, day) };
    await send(m, "meetingOrder", [{ as: chairOf(m).email, label: "set the meeting order", path: "/api/meeting-order", body }], 0);
    const after = await read();
    const said = m.log.join("\n");
    expect(
      orderedTops(after, day).map((x) => x.id),
      `the meeting is not in the order set\n${said}`,
    ).toEqual(order);
    // The order changes what comes when, never what is on.
    expect(agendaOf(after, day).toSorted(), `an order changed what is on the agenda\n${said}`).toEqual(before.toSorted());
  });

/** The chair's meeting tells the Worker which item is before the committee, or that it ended; everyone on it reads that. */
const meeting = (pick: number) =>
  new Command("meeting", [pick], async (m) => {
    const snap = await snapshot();
    const items = [null, ...agendaOf(snap.sets[0]!, DAY, snap)];
    const item = items[pick % items.length]!;
    const label: Label = item === null ? "end the meeting" : `take up #${item} in the meeting`;
    await send(m, "meeting", [{ as: chairOf(m).email, label, path: "/api/meeting", body: { set: SET, item } }], 0);
    const seen = await ask<{ item?: string }>(m, by(m, pick >> 4), `/api/meeting?set=${SET}`);
    expect(seen.item ?? null, `the meeting is on another item\n${m.log.join("\n")}`).toBe(item);
  });

/** Admin's Committee settings: the convention and the two rules; the cycle's name only while nothing is filed, as the Worker refuses it after (`cycle-used`). */
const committee = (pick: number) =>
  new Command("committee", [pick], async (m) => {
    const set = await read();
    const { cycle } = set.config;
    const body = {
      set: SET,
      expected: committeeRead(set.config),
      cycle: !set.proposals.length && pick % 2 ? String(Number(cycle) + 1) : cycle,
      convention: (pick >> 1) % 3 ? { name: "Annual Convention", date: `2027-06-${String((pick % 28) + 1).padStart(2, "0")}` } : null,
      committee_rules: (pick >> 3) % 2 ? { quorum: { label: "A majority", basis: "Art. V" } } : null,
    };
    await send(
      m,
      "committee",
      [{ as: chairEmail, label: "change the committee settings", path: "/api/admin/committee-settings", body }],
      0,
    );
  });

/** A chair who is no admin moves the adopting meeting's date, and nothing else (AdminCommittee.svelte `mayDate`). */
const meetingDate = (pick: number) =>
  new Command("meetingDate", [pick], async (m) => {
    const others = m.people.filter((p) => p.email !== chairEmail);
    if (!others.length) return count("meetingDate: nothing to do");
    const who = others[pick % others.length]!;
    let set = await read();
    // The date can be changed only once an admin has set the meeting.
    if (!set.config.convention) {
      const convention = { name: "Annual Convention", date: "2027-06-01" };
      m.log.push("chair: set the adopting meeting");
      await must(m, "/api/admin/committee-settings", { expected: committeeRead(set.config), convention });
      set = await read();
    }
    m.log.push(`chair: make ${who.name} chair while they move the meeting`);
    await must(m, "/api/members", { action: "set-role", email: who.email, role: "chair" });
    const convention = { ...(set.config.convention as object), date: `2027-07-${String((pick % 28) + 1).padStart(2, "0")}` };
    const body = { set: SET, expected: committeeRead(set.config), convention };
    await send(m, "meetingDate", [{ as: who.email, label: "move the meeting", path: "/api/admin/committee-settings", body }], 0);
    expect((await read()).config, m.log.join("\n")).toEqual({ ...set.config, convention });
    // A chair who stops being one takes the set's meeting line down with them, whoever put it up.
    m.log.push(`chair: make ${who.name} ${who.role} again`);
    await must(m, "/api/members", { action: "set-role", email: who.email, role: who.role });
    await checkRecord(m);
  });

/** The set's stored configuration, as the admin's own config.yml holds it (JSON is YAML). */
const configOf = async (): Promise<Record<string, unknown> & { statuses: Array<Record<string, unknown>> }> =>
  JSON.parse((await t.db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(SET).first<{ config_json: string }>())!.config_json);

/** What Set up sends, for a set that is there: refused, and nothing of it changes. */
async function refusedCreate(m: Model, body: Record<string, unknown>): Promise<void> {
  // `generatedAt` is the time of the assembly, not part of the record.
  const record = async () => ({ ...(await snapshot()), generatedAt: "" });
  const before = await record();
  const res = await kit.call("/api/admin/import-set", { ...body, create: true }, chairEmail, deps());
  expect([res.status, await res.text()], m.log.join("\n")).toEqual([409, '{"error":"set-exists"}']);
  expect(await record(), `a refused create changed the record\n${m.log.join("\n")}`).toEqual(before);
  count("create refused");
}

/** The set is imported again (Admin): its configuration alone, or with its document, the same or changed. */
const importSet = (pick: number, at: number, replace: boolean) =>
  new Command("importSet", [pick, at, +replace], async (m) => {
    const { text: adopted } = (await read()).documents[0]!.base;
    const { report_order, agenda_order, ...config } = await configOf(); // the file never holds the orders the chair set
    const files = [{}, { "bylaws.md": adopted }, { "bylaws.md": reword(adopted, at, replace) }][pick % 3]!;
    const body = { config: JSON.stringify({ ...config, short: `Party ${at}` }), files };
    const label = (["import the configuration", "import the set again", "import the set with a changed text"] as const)[pick % 3]!;
    await refusedCreate(m, body);
    await send(m, "importSet", [{ as: chairEmail, label, path: "/api/admin/import-set", body }], 0);
    const { report_order: report, agenda_order: agenda } = await configOf();
    expect([report, agenda], `the import lost an order of the chair's\n${m.log.join("\n")}`).toEqual([report_order, agenda_order]);
  });

/** A configuration with one status changed or dropped: refused where the record would read otherwise, and harmless where it is not. */
const reconfigure = (pick: number) =>
  new Command("reconfigure", [pick], async (m) => {
    const config = await configOf();
    const i = pick % config.statuses.length;
    const flag = (["decided", "in_package", "enables_fold", "carry_forward", null] as const)[(pick >> 4) % 5]!;
    const statuses = flag
      ? config.statuses.map((s, j) => (j === i ? { ...s, [flag]: !s[flag] } : s))
      : config.statuses.filter((_, j) => j !== i);
    m.log.push(`chair: try a configuration with ${String(config.statuses[i]!["id"])} ${flag ? `${flag} flipped` : "dropped"}`);
    const res = await kit.call("/api/admin/import-set", { config: JSON.stringify({ ...config, statuses }), files: {} }, chairEmail, deps());
    const said = res.ok ? "" : await res.text();
    expect(res.status, `reconfigure failed ${said}\n${m.log.join("\n")}`).toBeLessThan(500);
    count(res.ok ? "reconfigure" : "reconfigure refused");
    await checkRecord(m);
  });

/** The set is deleted as Admin does it, its people first; nothing of it is left. It is imported again and the committee seated, so the run goes on. */
const deleteSet = () =>
  new Command("deleteSet", [], async (m) => {
    const { text: adopted } = (await read()).documents[0]!.base;
    const { report_order: _, agenda_order: __, ...config } = await configOf();
    m.log.push("chair: delete the set, and import it again");
    const upload = { config: JSON.stringify(config), files: { "bylaws.md": adopted } };
    await refusedCreate(m, upload);
    const { revision } = await snapshot();
    const refused = await kit.call("/api/admin/delete-set", { set: SET, expectedDataVersion: revision }, chairEmail, deps());
    expect([refused.status, await refused.text()]).toEqual([409, '{"error":"has-people"}']);
    const cleared = await must(m, "/api/members", { action: "clear-set", expectedDataVersion: revision });
    await must(m, "/api/admin/delete-set", { expectedDataVersion: cleared["dataVersion"] });
    const { results: tables } = await t.db
      .prepare(
        // Not the admin log, which outlives its set.
        "SELECT m.name FROM sqlite_master m WHERE m.type = 'table' AND m.name <> 'audit_log' AND EXISTS (SELECT 1 FROM pragma_table_info(m.name) c WHERE c.name = 'set_id')",
      )
      .all<{ name: string }>();
    expect(tables.length).toBeGreaterThan(10);
    for (const { name } of tables)
      expect(
        await t.db.prepare(`SELECT COUNT(*) AS n FROM "${name}" WHERE set_id = ?`).bind(SET).first(),
        `${name} keeps rows of a deleted set\n${m.log.join("\n")}`,
      ).toEqual({ n: 0 });
    expect((await snapshot()).sets).toEqual([]);
    const again = await kit.call("/api/admin/import-set", { ...upload, create: true }, chairEmail, deps());
    expect(again.status, `the set is not taken again ${await again.text()}\n${m.log.join("\n")}`).toBe(201);
    await seat(m);
    m.uncleared = undefined;
    m.kept.clear(); // proposals are numbered from 1 again
    count("deleteSet");
    await checkRecord(m);
  });

/** A seed file (Admin): a proposal nobody here filed, some with an amendment, a competing version or a minority report against it. */
const seed = (pick: number, at: number) =>
  new Command("seed", [pick, at], async (m) => {
    const doc = (await read()).documents[0]!.base.text;
    const lines = doc.split("\n");
    // A seed names wording that occurs once.
    const once = sentencesOf(doc)
      .map((i) => lines[i]!)
      .filter((line) => doc.split(line).length === 2);
    if (!once.length) return count("seed: nothing to do");
    const find = once[at % once.length]!;
    const id = `S${++made}`;
    const one = (own: string, words: string, more: Record<string, unknown> = {}) => ({
      id: own,
      title: `Seeded ${own}`,
      justification: "It reads better.",
      edits: [{ find, replace: words }],
      ...more,
    });
    const words = `The board votes ${made}.`;
    const proposals = [
      [one(id, words)],
      [one(id, words), { ...one(`${id}.a1`, ""), parent: id, edits: [{ find: words, replace: `The board votes ${made} times.` }] }],
      [one(id, words, { alternatives: [`${id}B`] }), one(`${id}B`, `The chair votes ${made}.`, { alternatives: [id] })],
      [one(id, words), one(`${id}M`, `The clerk votes ${made}.`, { minority_report: { for: id } })],
    ][pick % 4]!;
    const label: Label = `seed #${proposals.map((p) => p.id).join(" #")}`;
    const body = { seed: JSON.stringify({ set: SET, proposals }) };
    await send(m, "seed", [{ as: chairEmail, label, path: "/api/admin/seed", body }], 0);
  });

/** "Review wording" (MachineReview.svelte), where the Worker says one can start; an admin turns reviews on first. The endpoint fails one time in four. */
const review = (pick: number) =>
  new Command("review", [pick], async (m) => {
    const snap = await snapshot();
    answers = pick % 4 > 0;
    const { config } = await ask<{ config: ReviewConfig }>(m, chairOf(m), "/api/admin/review");
    if (!config.enabled) {
      const consent = { confirmThirdParty: true, confirmHost: config.endpointHost, confirmVisibility: snap.visibility };
      const body = {
        enabled: true,
        model: "a-model",
        mode: (pick >> 2) % 2 ? "auto" : "button",
        hourlyLimit: 500,
        personHourlyLimit: 100,
        ...consent,
      };
      return send(m, "review settings", [{ as: chairEmail, label: "turn machine review on", path: "/api/admin/review-settings", body }], 0);
    }
    const open = snap.sets[0]!.proposals.filter((p) => p.state === "open");
    const voters = m.people.filter((p) => mayPropose(whoIs(p), SET));
    if (!open.length) return count("review: nothing to do");
    const [p, who] = [open[(pick >> 4) % open.length]!, voters[(pick >> 8) % voters.length]!];
    type Read = { runnable: boolean; review: ReviewView | null; stale: boolean };
    const view = () => ask<Read>(m, who, `/api/review?set=${SET}&number=${p.number}`);
    expect((await view()).runnable, "reviews are on and the endpoint is the one allowed").toBe(true);
    await send(
      m,
      "review",
      [{ as: who.email, label: `review #${p.id}`, path: "/api/review", body: { set: SET, number: p.number, expectedRev: p.revision } }],
      0,
    );
    expect(await view(), `the review is not on the record\n${m.log.join("\n")}`).toMatchObject({
      stale: false,
      review: { state: answers ? "done" : "failed", revs: { [p.number]: p.revision } },
    });
  });

/** "Update all" (UpdateAll.svelte), by the run the button starts: it brings every proposal it counts up to date. */
const updateEach = (pick: number) =>
  new Command("updateAll", [pick], async (m) => {
    const scope = pick % 2 ? "all" : "package";
    let set = await read();
    const behind = behindCount(set, scope);
    if (!behind) return count("updateAll: nothing to do");
    m.log.push(`chair: update all (${scope})`);
    const { items, message } = await updateAll(set, scope, {
      current: () => set,
      stop: () => undefined,
      save: async (request) => {
        const out = await request(async (path, body) => {
          const res = await kit.call(path, body as Record<string, unknown>, chairEmail, deps());
          const data = (await res.json()) as Record<string, unknown>;
          return res.ok
            ? { ok: true, status: res.status, data }
            : { ok: false, refusal: { status: res.status, error: String(data["error"]) } };
        }, "");
        set = await read();
        return out.ok ? { kind: "saved", data: out.data } : { kind: "refused", refusal: out.refusal };
      },
    });
    const said = `${JSON.stringify(items)}\n${m.log.join("\n")}`;
    expect(message, said).toBeUndefined();
    expect(
      items.filter((x) => x.outcome === "Failed"),
      `an update failed ${said}`,
    ).toEqual([]);
    expect(behindCount(set, scope), `still behind after the run ${said}`).toBe(0);
    count("updateAll");
    await checkRecord(m);
  });

const n = fc.nat();
const at = fc.nat(40);
const commands = [
  // Filing and amending are listed twice: most other commands need something to act on.
  fc.tuple(n, at, fc.boolean()).map((a) => file(...a)),
  fc.tuple(n, at, fc.boolean()).map((a) => file(...a)),
  fc.tuple(n, at, fc.boolean()).map((a) => amend(...a)),
  fc.tuple(n, at, fc.boolean()).map((a) => amend(...a)),
  n.map(comment),
  n.map(withdraw),
  n.map(bringBack),
  n.map(update),
  fc.tuple(n, at, fc.boolean()).map((a) => edit(...a)),
  // The chair's step is what moves a record, so it comes up most.
  n.map(step),
  n.map(step),
  n.map(step),
  n.map(people),
  fc.tuple(at, fc.boolean()).map((a) => adopt(...a)),
  n.map(newTerm),
  fc.constant(null).map(restore),
  fc.tuple(n, at, fc.boolean()).map((a) => idea(...a)),
  fc.tuple(n, at, fc.boolean()).map((a) => ideaStep(...a)),
  // An answer needs a suggestion still open on wording that still stands.
  ...Array.from({ length: 4 }, () => fc.tuple(n, at).map((a) => suggest(...a))),
  ...Array.from({ length: 5 }, () => n.map(suggestionStep)),
  n.map(publish),
  fc.tuple(n, at, fc.boolean()).map((a) => page(...a)),
  fc.tuple(n, at, fc.boolean()).map((a) => page(...a)),
  fc.tuple(n, at, fc.boolean()).map((a) => page(...a)),
  n.map(chairs),
  n.map(rationale),
  n.map(rationale),
  n.map(takeBackComment),
  fc.tuple(n, at, fc.boolean()).map((a) => agreed(...a)),
  n.map(rank),
  n.map(reportOrder),
  n.map(meetingOrder),
  n.map(several),
  n.map(meeting),
  n.map(committee),
  n.map(meetingDate),
  fc.tuple(n, at, fc.boolean()).map((a) => importSet(...a)),
  n.map(reconfigure),
  // Deleting the set ends all there was to act on, so it comes up least.
  fc.oneof({ weight: 3, arbitrary: n.map(step) }, { weight: 1, arbitrary: fc.constant(null).map(deleteSet) }),
  fc.tuple(n, at).map((a) => seed(...a)),
  n.map(review),
  n.map(review),
  n.map(updateEach),
  n.map(together),
  n.map(together),
  n.map(relateTied),
  fc.tuple(n, at, fc.boolean()).map((a) => editTied(...a)),
];

/** What a committee has done before the run: filed, amended and decided, so the rarer commands find something to act on. */
const opening = fc.array(
  fc.oneof(
    { weight: 3, arbitrary: fc.tuple(n, at, fc.boolean()).map((a) => file(...a)) },
    { weight: 2, arbitrary: fc.tuple(n, at, fc.boolean()).map((a) => amend(...a)) },
    { weight: 4, arbitrary: n.map(step) },
    { weight: 1, arbitrary: fc.tuple(n, at, fc.boolean()).map((a) => idea(...a)) },
    { weight: 1, arbitrary: fc.tuple(n, at, fc.boolean()).map((a) => agreed(...a)) },
    { weight: 1, arbitrary: at.map(revised) },
  ),
  { maxLength: 12, size: "max" },
);

/** An empty committee with one short document (an import refuses an empty one) and the fixed members. */
async function begin(lines: string[], barred = false): Promise<Model> {
  await t.reset();
  made = 0;
  lastRead = 0;
  answers = true;
  await addSet(t.db, SET, {
    cycle: "2027",
    template: [{ heading: "Justification", role: "rationale" }],
    statuses: STATUSES,
    ...(barred && { minority_report: { allowed: false } }),
    documents: [{ id: DOC, file: "bylaws.md", title: "Bylaws", kind: "Bylaws" }],
  });
  for (const p of PEOPLE) await addPerson(p);
  signIns = PEOPLE.map((p) => p.email);
  await setDocument(t.db, SET, DOC, `${(lines.length ? lines : ["# Bylaws"]).join("\n")}\n`);
  return { people: [...PEOPLE], log: [], writers: new Map(), kept: new Map() };
}

/** Sends the offers with these labels in turn, as the chair; each must be on offer at that point. */
async function replay(
  model: Model,
  steps: Array<[label: string, offers: (m: Model, set: SetSnapshot) => Offer[] | Promise<Offer[]>]>,
): Promise<void> {
  for (const [label, offers] of steps) {
    const found = (await offers(model, await read())).filter((o) => o.as === chairEmail && o.label === label);
    expect(found.length, `not offered: ${label}`).toBeGreaterThan(0);
    await send(model, "pinned", found, 0);
  }
}

const filed = (m: Model, set: SetSnapshot) => fileOffers(m, set, 0, false);
const amended = (m: Model, set: SetSnapshot) => amendOffers(m, set, 0, false);

it.skipIf(workerd)("offers no Fold in over an unsettled amendment to the amendment", async () => {
  const model = await begin([]);
  await replay(model, [
    ["file a proposal", filed],
    ["amend #A", amended],
    ["record adopted on #A.a1", stepOffers],
    ["amend #A.a1", amended],
  ]);
  const set = await read();
  const p = set.proposals.find((x) => x.id === "A.a1")!;
  expect(stepOf(set, p, "chair")).toMatchObject({ kind: "decided", fold: false, first: { child: { id: "A.a1.a1" }, why: "decide" } });
});

it.skipIf(workerd)("offers no Amend under a withdrawn proposal", async () => {
  const model = await begin([]);
  await replay(model, [
    ["file a proposal", filed],
    ["amend #A", amended],
    ["record adopted on #A.a1", stepOffers],
  ]);
  const a = (await read()).proposals.find((x) => x.id === "A")!;
  const res = await kit.call(
    `/api/proposal/${a.number}/withdraw`,
    { set: SET, date: DAY, expectedRev: a.revision, action: "withdraw", note: "Not now." },
    chairEmail,
    deps(),
  );
  expect(res.ok, await res.text()).toBe(true);
  const set = await read();
  expect(
    amendable(
      set,
      set.proposals.find((x) => x.id === "A.a1")!,
    ),
  ).toBe(false);
});

it.skipIf(workerd)("accepts whatever it offers, through any sequence of actions", { timeout: 1_200_000 }, async () => {
  ran.clear();
  taken.clear();
  wanted = [];
  patched = 0;
  assembled = 0;
  try {
    const sequence = (all: typeof commands) =>
      fc.asyncProperty(
        text,
        // A set whose own rule bars minority reports, one time in five.
        fc.nat(4).map((x) => x === 0),
        opening,
        fc.commands([...all, n.map(settings)], { maxCommands: 30, size: "max" }),
        async (lines, barred, first, cmds) => {
          const model = await begin(lines, barred);
          for (const c of first) await c.run(model);
          await fc.asyncModelRun(() => ({ model, real: t }), cmds);
        },
      );
    await fc.assert(sequence(commands));
    // Chance leaves a rare one out of some runs. More sequences then go for what is left, until each has been taken or the batches run out.
    const rare = [
      ...Array.from({ length: 16 }, () => fc.tuple(n, at, fc.boolean()).map((a) => page(...a))),
      ...Array.from({ length: 8 }, () => n.map(step)),
      ...Array.from({ length: 6 }, () => n.map(rationale)),
      ...Array.from({ length: 4 }, () => fc.tuple(n, at, fc.boolean()).map((a) => ideaStep(...a))),
      ...Array.from({ length: 4 }, () => n.map(suggestionStep)),
      ...[chairs, takeBackComment, publish, publish, publish, publish, together, relateTied].map((command) => n.map(command)),
      at.map(revised),
    ];
    for (let more = 0; (wanted = untried()).length && more < 60; more++) {
      count("extra batches");
      await fc.assert(sequence([...commands, ...rare]), { numRuns: 20 }).catch((e: Error) => {
        // The seed alone does not run it again: these sequences also draw on `rare` and go for what was left.
        e.message = `in an extra batch, going for ${wanted.join(", ")}\n${e.message}`;
        throw e;
      });
    }
    const left = untried();
    expect(
      left,
      `no sequence got through: ${left.join(", ")}. Give a route a command here or a reason in ELSEWHERE, a button or an action a request it can send`,
    ).toEqual([]);
    expect(
      Object.keys(ELSEWHERE).filter((label) => taken.has(label) || !ROUTES.some((r) => r.label === label)),
      "in ELSEWHERE, but a command reaches it or there is no such route",
    ).toEqual([]);
    expect(assembled, "read.ts no longer says when it assembles, so patched reads cannot be told").toBeGreaterThan(0);
    expect(patched, "no write patched the stored snapshot, so none was compared").toBeGreaterThan(0);
  } finally {
    wanted = []; // the crawl's databases depend on their seed alone
    // What was done, refused or had nothing to do.
    if (process.env.PROPERTY_RUNS) process.stdout.write(`${JSON.stringify(Object.fromEntries([...ran].sort()))}\n`);
  }
});

/** Built by the schema, or again by the Worker (the fixtures' headers say the same). */
const LEFT_OUT = /^(sqlite_|snapshot_|backup_|sign_in_state$|review_settings$|schema_steps$|update_status$)/;

/** Every row as an INSERT, for e2e/backend/start.mjs; members' fingerprints under the key that server runs with. */
async function dump(): Promise<string> {
  const { results: tables } = await t.db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY rowid")
    .all<{ name: string }>();
  const literal = (v: unknown) => (v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
  const out = ["DELETE FROM instance_settings;", "PRAGMA defer_foreign_keys=TRUE;"];
  for (const { name } of tables.filter((x) => !LEFT_OUT.test(x.name)))
    for (const row of (await t.db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all<Record<string, unknown>>()).results) {
      const columns = Object.keys(row).map((c) => `"${c}"`);
      const values = Object.values(row).map(literal);
      out.push(`INSERT INTO "${name}" (${columns.join(",")}) VALUES (${values.join(",")});`);
    }
  let sql = `${out.join("\n")}\n`;
  // The admin the crawl signs in as (fixtures/lived-in.sql has the same one).
  sql += `INSERT INTO members (fingerprint, name, admin, created_at) VALUES ('${await fingerprint(ADMIN_EMAIL, SERVER_KEY)}', 'E2E Admin', 1, '2026-11-18T00:00:00Z');\n`;
  for (const { email } of [...PEOPLE, ...NEWCOMERS])
    sql = sql.replaceAll(await fingerprint(email, KEY), await fingerprint(email, SERVER_KEY));
  return sql;
}

// Databases for the invariant crawl (SPEC §13): CRAWL_OUT names the folder, CRAWL_SEED the first seed, CRAWL_COUNT how many.
it.runIf(process.env.CRAWL_OUT)("writes databases for the crawl", { timeout: 1_200_000 }, async () => {
  const adopted = readFileSync(resolve(import.meta.dirname, "../../texts/birthday-party/bylaws.md"), "utf8")
    .trimEnd()
    .split("\n");
  const held = (m: Model, email: string) => m.people.find((p) => p.email === email)?.role;
  mkdirSync(process.env.CRAWL_OUT!, { recursive: true });
  let left = Number(process.env.CRAWL_COUNT ?? 3);
  for (let seed = Number(process.env.CRAWL_SEED ?? 1); left; seed++) {
    const run = fc.tuple(opening, fc.commands(commands, { maxCommands: 60, size: "max" }));
    const [first, cmds] = (await fc.sample(run, { seed, numRuns: 1 }))[0]!;
    const model = await begin(adopted);
    for (const c of first) await c.run(model);
    await fc.asyncModelRun(() => ({ model, real: t }), cmds);
    // The crawl signs in as these two, and reads a published edition.
    const set = await read();
    if (set.proposals.length < 5 || held(model, "ann@example.org") !== "member" || held(model, "nia@example.org") !== "nonvoting") continue;
    if (!set.editions.length) continue;
    writeFileSync(resolve(process.env.CRAWL_OUT!, `seed-${seed}.sql`), await dump());
    writeFileSync(resolve(process.env.CRAWL_OUT!, `seed-${seed}.txt`), `${model.log.join("\n")}\n`);
    left--;
  }
});
