// Random sequences of committee actions against the real write handlers (SPEC §5, §9, §19). A step is an action the app's own rules
// (app/core) offer somebody, or one of the `attempt`s below that may be refused; the record is checked after each. A failure shrinks
// to the shortest sequence. PROPERTY_RUNS raises the number of sequences.
import * as fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { amendable, openAmendments, stepOf } from "../core/chairStep";
import { isDecided } from "../core/decision";
import { retypable } from "../core/edit/draft";
import { freezeEdition } from "../core/edition";
import { newBaseText } from "../core/edit/draft";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { isNoChange } from "../core/minority";
import { closeRows, ratifyStatuses } from "../core/newTerm";
import { reopensAbove } from "../core/proposalView";
import { leftOut, notRecommended, packageList, proposalEntry, reportList } from "../core/report";
import { isWithdrawn } from "../core/select";
import { mayComment, mayPropose, type Session } from "../core/session";
import type { SetSnapshot, SnapProposal } from "../core/snapshot";
import { text } from "../core/testgen";
import type { AccessClient } from "./access";
import { handleRead } from "./read";
import { addMember, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { KEY, ORIGIN, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

if (process.env.PROPERTY_RUNS) fc.configureGlobal({ numRuns: Number(process.env.PROPERTY_RUNS) });

const SET = "birthday-party";
const DOC = "bylaws";
const DAY = "2026-11-17";
// The fixture committee's statuses (texts/birthday-party/config.yml).
const STATUSES = [
  { id: "discussing", label: "Under discussion", applies_to: ["proposal"], default: true },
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
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

let signIns: string[] = [];
const access: AccessClient = {
  read: async () => [...signIns],
  write: async (emails) => void (signIns = [...emails]),
};
const kit = writeKit(() => t.db);
const deps = () => kit.deps({ access: () => access });

async function addPerson(p: Person) {
  await addMember(t.db, { fingerprint: await fingerprint(p.email, KEY), name: p.name, admin: !!p.admin, roles: { [SET]: p.role } });
}

/** `uncleared`: the closed cycle whose roles are not yet cleared. */
type Model = { people: Person[]; log: string[]; uncleared?: string };

const snapshot = () => assembleSnapshot(t.db);
const read = async (): Promise<SetSnapshot> => (await snapshot()).sets.find((s) => s.id === SET)!;
const whoIs = (p: Person): Session => ({ name: p.name, admin: !!p.admin, roles: { [SET]: p.role } });

/** One thing a screen offers one person: what the button says it does, and the request it sends. */
type Offer = { as: string; label: string; path: string; body: Record<string, unknown>; on?: string };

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

async function draft(set: SetSnapshot, parent: SnapProposal | undefined, at: number, replace: boolean) {
  const base = newBaseText(set, parent, DOC);
  return {
    set: SET,
    title: `Change ${at}`,
    sections: [],
    changes: [{ doc: DOC, baseSha: await sha256Hex(base), text: reword(base, at, replace) }],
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
  // KNOWN 2 (pinned below): Amend is offered under a closed proposal too, so those are left out here.
  for (const parent of set.proposals.filter((p) => amendable(p) && !gone(set, p))) {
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
          body: { set: SET, number: p.number, body: "Looks right to me." },
        })),
    );
}

/** The chair's step (NoteChair.svelte), as each person sees it on each proposal. */
function stepOffers(model: Model, set: SetSnapshot): Offer[] {
  return model.people.flatMap((who) =>
    set.proposals.flatMap((p) => {
      const step = stepOf(set, p, who.role);
      const at = { set: SET, date: DAY };
      const offer = (label: string, body: Record<string, unknown>, path = "/api/status"): Offer => ({
        as: who.email,
        label: `${label} #${p.id}`,
        path,
        body: { ...at, ...body },
        on: p.id,
      });
      const about = { number: p.number };
      const record = (outcomes: Array<{ id: string }>) =>
        outcomes.map((o) =>
          offer(`record ${o.id} on`, {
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
      const above = set.proposals.find((q) => q.id === p.parentId);
      return [
        offer("reopen", {
          ...about,
          event: "status",
          reconsidersEventId: Number(step.standing.id),
          note: "Take it again.",
          reopens: reopensAbove(set, p).map((r) => r.decision),
        }),
        // KNOWN 1 (pinned below): Fold in is offered over an amendment to this one that is undecided, or adopted and not folded.
        ...(step.fold && above && !openAmendments(set, p).some((c) => !isDecided(set, c) || c.status === "adopted")
          ? [offer("fold in", { expectedRev: p.revision }, `/api/proposal/${p.number}/fold`)]
          : []),
      ];
    }),
  );
}

/** Chair's People screen: add, remove, change role. */
function peopleOffers(model: Model): Offer[] {
  const chair = model.people.find((p) => p.role === "chair")!;
  const send = (label: string, body: Record<string, unknown>): Offer => ({ as: chair.email, label, path: "/api/members", body });
  const others = model.people.filter((p) => p !== chair);
  return [
    ...NEWCOMERS.filter((n) => !model.people.some((p) => p.email === n.email)).map((n) =>
      send(`add ${n.name}`, { action: "add", email: n.email, name: n.name, set: SET, role: "member" }),
    ),
    ...others.map((p) => send(`remove ${p.name}`, { action: "remove", email: p.email, set: SET })),
    ...others.flatMap((p) =>
      ["member", "alternate", "nonvoting"]
        .filter((r) => r !== p.role)
        .map((role) => send(`make ${p.name} ${role}`, { action: "set-role", email: p.email, set: SET, role })),
    ),
  ];
}

/** Rules that hold after every step, whatever was done. */
async function checkRecord(model: Model) {
  const snap = await snapshot();
  const set = snap.sets.find((s) => s.id === SET)!;
  const where = () => model.log.join("\n");
  // What the app serves: one person a step, in turn, so every role reads it over a run.
  const reader = model.people[model.log.length % model.people.length]!;
  const served = (await handleRead(new Request(`${ORIGIN}/api/snapshot`, { headers: { "x-email": reader.email } }), deps()))!;
  expect(served.status, `${reader.name} cannot read the record\n${where()}`).toBe(200);
  for (const json of [JSON.stringify(snap), await served.text()])
    expect(json.match(/[\w.]+@example\.org/g), `raw address in the snapshot\n${where()}`).toBeNull();
  // Commenting and amending do not move an item, so only the chair's step counts.
  const movable = new Set(stepOffers(model, set).map((o) => o.on));
  for (const p of set.proposals.filter((p) => p.state === "open")) {
    // Under a closed proposal the record stays as it is: nothing to move, but its wording is still checked.
    if (!gone(set, p)) {
      // Waiting on something below: that one must offer the move.
      const waits = model.people.some((w) => stepOf(set, p, w.role).kind === "first");
      // Behind and not locked: Proposal.svelte offers Update, a retype or Withdraw, rules this test cannot ask (see `attempt`).
      expect(movable.has(p.id) || waits || (!!p.behind && !p.locked), `no one can move open #${p.id}\n${where()}`).toBe(true);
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
    if (set.config.statuses.find((s) => s.id === p.status)?.in_package)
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
  if (final.ok)
    expect(final.payload.proposals.map((p) => p.id).sort(), `Final does not list what the Notice does\n${where()}`).toEqual(
      [...noticed].sort(),
    );
}

/** How often each command was done, was refused, or had nothing to do. */
const ran = new Map<string, number>();
const count = (kind: string) => ran.set(kind, (ran.get(kind) ?? 0) + 1);

async function send(model: Model, kind: string, offers: Offer[], pick: number): Promise<Record<string, unknown> | undefined> {
  if (!offers.length) return void count(`${kind}: nothing to do`);
  const o = offers[pick % offers.length]!;
  model.log.push(`${o.as.split("@")[0]}: ${o.label}`);
  const res = await kit.call(o.path, o.body, o.as, deps());
  const answer = await res.text();
  // SPEC §5: Fold in may answer `409 fold-conflict` when the adopted text moved under both.
  const conflict = o.path.endsWith("/fold") && res.status === 409 && answer.includes('"fold-conflict"');
  expect(res.ok || conflict, `offered but refused ${res.status} ${answer}\n${model.log.join("\n")}`).toBe(true);
  count(conflict ? "fold-conflict" : kind);
  if (kind === "people") {
    const body = o.body as { action: string; email: string; name?: string; role?: string };
    if (body.action === "add") model.people.push({ email: body.email, name: body.name!, role: body.role! });
    else if (body.action === "remove") model.people = model.people.filter((p) => p.email !== body.email);
    else model.people = model.people.map((p) => (p.email === body.email ? { ...p, role: body.role! } : p));
  }
  await checkRecord(model);
  return JSON.parse(answer) as Record<string, unknown>;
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

/** NewTerm.svelte offers one of two things: close the cycle, or, once closed, clear its roles. */
const newTerm = (flip: number) =>
  new Command("newTerm", [flip], async (m) => {
    if (m.uncleared) return clearRoles(m, m.uncleared);
    const snap = await snapshot();
    const set = snap.sets[0]!;
    const rows = closeRows(set).map((r, i) => {
      const carry = r.group !== "amendment" && (r.suggested.kind === "carry") !== !!((flip >> (i % 30)) & 1);
      return { number: r.number, outcome: carry ? "carry" : "close" };
    });
    const c = set.config;
    const body = {
      set: SET,
      expectedDataVersion: snap.revision,
      expected: { cycle: c.cycle },
      cycle: String(Number(c.cycle) + 1),
      convention: null,
      rows: rows.map((r) => {
        const passed = set.proposals.find((p) => p.number === r.number)?.passedFirst !== undefined;
        // "It passed the first of the two votes it needs" (NewTerm.svelte): ticked for some carried rows, kept once ticked.
        const ratify = r.outcome === "carry" && (passed || !!((flip >> ((r.number % 15) + 15)) & 1));
        return ratify ? { ...r, ratifyStatus: ratifyStatuses(set)[0]!.id } : r;
      }),
      date: DAY,
    };
    const done = await send(m, "newTerm", [{ as: chairEmail, label: "close the cycle", path: "/api/admin/new-term", body }], 0);
    m.uncleared = (done!["receipt"] as { id: string }).id;
  });

/** Clears the roles and seats the same committee again, as one step: a committee with no roles has nothing to offer. */
async function clearRoles(m: Model, transition: string) {
  const call = async (body: Record<string, unknown>) => {
    const res = await kit.call("/api/members", { set: SET, ...body }, chairEmail, deps());
    expect(res.ok, `${String(body["action"])} refused ${res.status} ${await res.text()}\n${m.log.join("\n")}`).toBe(true);
  };
  m.log.push("chair: clear the roles and seat the committee again");
  await call({ action: "clear-set", expectedDataVersion: (await snapshot()).revision, transition });
  for (const p of m.people)
    await call(
      p.email === chairEmail
        ? { action: "set-role", email: p.email, role: p.role }
        : { action: "add", email: p.email, name: p.name, role: p.role },
    );
  m.uncleared = undefined;
  count("clearRoles");
  await checkRecord(m);
}

/** A backup without what restoring is bound to change. */
const stable = (a: Record<string, unknown>) => {
  const { data_version, updated_at, ...settings } = a["instanceSettings"] as Record<string, unknown>;
  return { ...a, instanceSettings: settings };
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
    expect(stable(await kit.archive(chairEmail, deps())), `the second backup differs\n${m.log.join("\n")}`).toEqual(stable(archive));
    count("restore");
    await checkRecord(m);
  });

/**
 * Author and chair actions whose "is it offered" rule is written inline in Proposal.svelte, not in app/core, so this test cannot
 * ask it. Anyone tries them on anything: a refusal is fine, a crash or a broken record is not.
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
];

/** An empty committee with one short document and the fixed members. */
async function begin(lines: string[]): Promise<Model> {
  await t.reset();
  await addSet(t.db, SET, {
    cycle: "2027",
    statuses: STATUSES,
    documents: [{ id: DOC, file: "bylaws.md", title: "Bylaws", kind: "Bylaws" }],
  });
  for (const p of PEOPLE) await addPerson(p);
  signIns = PEOPLE.map((p) => p.email);
  await setDocument(t.db, SET, DOC, lines.length ? `${lines.join("\n")}\n` : "");
  return { people: [...PEOPLE], log: [] };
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

/**
 * A known bug, kept failing. Only `rule` may fail it: if `reach` cannot get to the bug any more, the test returns and so goes red,
 * as it does once the rule holds.
 */
const pinned = <T>(name: string, reach: () => Promise<T>, rule: (at: T) => Promise<void>) =>
  it.skipIf(workerd).fails(name, async () => {
    let got: T;
    try {
      got = await reach();
    } catch (e) {
      console.error("the steps to a pinned bug no longer work", e);
      return;
    }
    await rule(got);
  });

// KNOWN 1: an amendment filed after A.a1 was adopted leaves Fold in on offer; the Worker answers 409 open-amendments (core/chairStep.ts stepOf).
pinned(
  "folds in whenever it offers to",
  async () => {
    const model = await begin([]);
    await replay(model, [
      ["file a proposal", filed],
      ["amend #A", amended],
      ["record adopted on #A.a1", stepOffers],
      ["amend #A.a1", amended],
    ]);
    return read();
  },
  async (set) => {
    const p = set.proposals.find((x) => x.id === "A.a1")!;
    const step = stepOf(set, p, "chair");
    if (step.kind !== "decided" || !step.fold) return;
    const res = await kit.call(`/api/proposal/${p.number}/fold`, { set: SET, date: DAY, expectedRev: p.revision }, chairEmail, deps());
    expect(res.status, await res.text()).toBe(200);
  },
);

// KNOWN 2: an adopted amendment stays open when #A is withdrawn and still offers Amend (core/chairStep.ts amendable); Save answers parent-closed.
pinned(
  "accepts an amendment wherever it offers Amend",
  async () => {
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
    const parent = set.proposals.find((x) => x.id === "A.a1")!;
    return { parent, body: await draft(set, parent, 1, false) };
  },
  async ({ parent, body }) => {
    if (!amendable(parent)) return;
    const res = await kit.call("/api/propose", body, chairEmail, deps());
    expect(res.ok, await res.text()).toBe(true);
  },
);

it.skipIf(workerd)("accepts whatever it offers, through any sequence of actions", { timeout: 1_200_000 }, async () => {
  ran.clear();
  try {
    await fc.assert(
      fc.asyncProperty(text, fc.commands(commands, { maxCommands: 30, size: "max" }), async (lines, cmds) => {
        const model = await begin(lines);
        await fc.asyncModelRun(() => ({ model, real: t }), cmds);
      }),
    );
  } finally {
    // What was done, refused or had nothing to do.
    if (process.env.PROPERTY_RUNS) process.stdout.write(`${JSON.stringify(Object.fromEntries([...ran].sort()))}\n`);
  }
});
