// Report rationales after the vote (SPEC.md §5 Rationales after passage; §9; §20). A member supplies the explanation for one rationale
// heading of a standing top-level recommendation; the set's chair accepts one for the Report, or declines it. None touches the voted
// revision, status or lock. Each submission is bound to the decision and the revision it voted, and names the acceptance it would replace, so a reconsideration,
// a new decision or a competing acceptance leaves it stale and it must be supplied and reviewed again. Unaccepted text is committee-only:
// it is read here, never in the snapshot.
import { standingDecision, type EventKind, type StateEvent, type StatusConfig } from "../core/deriveState";
import type { RationaleRecord, RationaleState, TemplateEntry } from "../core/snapshot";
import type { D1, D1Statement } from "./d1";
import { eventsOf, proposalOf, type Event } from "./placement";
import { privately, refuse, type ReadDeps } from "./read";
import { commitStored, revisionOnly } from "./stored";
import { MAY, SET_ID, bump, commit, created, guard, mayDo, oneLine, readVersion, roleGuard, roleStill, text, type Ctx } from "./writeKit";

const bad = () => refuse(400, "bad-request");
const NUMBER = /^[1-9]\d{0,9}$/;
const MAX_HEADING = 80;
const MAX_TEXT = 10_000; // a body section's limit (propose.ts)
const isId = (v: unknown, min: number): v is number => Number.isSafeInteger(v) && (v as number) >= min;
/** Event kinds that leave the standing decision as it is: a vote on its placement, a corrected count, a new author and what it goes with. */
const BESIDE = ["placement", "correction", "assigned", "goes-with"];

type Row = {
  id: number;
  decision_id: number;
  bound_rev: number;
  heading: string;
  text: string;
  submitter_name: string;
  submitted_at: string;
  previous_accepted_id: number | null;
  acceptor_name: string | null;
  accepted_at: string | null;
  decliner_name: string | null;
  declined_at: string | null;
};
const COLUMNS =
  "id, decision_id, bound_rev, heading, text, submitter_name, submitted_at, previous_accepted_id, acceptor_name, accepted_at, decliner_name, declined_at";

const rationaleHeadings = (template: readonly TemplateEntry[]): string[] =>
  template.filter((t) => t.role === "rationale").map((t) => t.heading);

/** The latest acceptance for each decision and heading (`decision/heading` → id). Each acceptance names the one before it, so the latest is the highest id. */
function currentAccepted(rows: readonly Pick<Row, "id" | "decision_id" | "heading" | "accepted_at">[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows)
    if (r.accepted_at !== null) out.set(`${r.decision_id}/${r.heading}`, Math.max(out.get(`${r.decision_id}/${r.heading}`) ?? 0, r.id));
  return out;
}

type Standing = { decision: Event; inPackage: boolean } | null;
/** The decision that stands and whether it puts the proposal in the package; null when undecided or reconsidered. */
function standingOf(events: Event[], statuses: StatusConfig[]): Standing {
  const history: StateEvent[] = events.map((e) => ({
    id: e.id,
    kind: e.event_kind as EventKind,
    status: e.status_id,
    reconsiders: e.reconsiders_event_id,
  }));
  const decision = events.find((e) => e.id === standingDecision(history, statuses, "proposal"));
  return decision ? { decision, inPackage: statuses.find((s) => s.id === decision.status_id)?.["in_package"] === true } : null;
}

/** Pending, accepted, declined, superseded or stale, from the row's binding against what stands now (SPEC §5): never stored. */
function stateOf(r: Row, standing: Standing, headings: readonly string[], current: Map<string, number>): RationaleState {
  const applies =
    standing !== null &&
    standing.inPackage &&
    r.decision_id === standing.decision.id &&
    r.bound_rev === standing.decision.bound_rev &&
    headings.includes(r.heading);
  const latest = current.get(`${r.decision_id}/${r.heading}`) ?? 0;
  if (r.accepted_at !== null) return applies && latest === r.id ? "accepted" : "superseded";
  if (r.declined_at !== null) return "declined";
  return applies && (r.previous_accepted_id ?? 0) === latest ? "pending" : "stale";
}

/** The last event that could change which decision stands: placement votes and count corrections do not. */
const lastDecisive = (events: Event[]): number =>
  events.filter((e) => !BESIDE.includes(e.event_kind)).reduce((m, e) => Math.max(m, e.id), 0);

/** Shared by both writes: the proposal, its standing package recommendation and the rationale headings, or a refusal. */
async function eligible(ctx: Ctx, set: string, number: number) {
  const found = await proposalOf(ctx, set, number);
  if (found instanceof Response) return found;
  const { row, statuses, template, configJson } = found;
  if (row.parent_id !== null) return bad(); // an amendment's report explanation is its parent's
  // A declared minority report is the signers' own: the Report keeps the words they signed (SPEC §5).
  if (await ctx.db.prepare("SELECT 1 FROM minority_reports WHERE set_id = ? AND proposal_id = ?").bind(set, row.id).first())
    return refuse(409, "minority-report");
  if (row.state !== "open") return refuse(409, "closed");
  const events = await eventsOf(ctx, set, row.id);
  const standing = standingOf(events, statuses);
  if (!standing) return refuse(409, "not-decided");
  if (!standing.inPackage) return refuse(409, "not-recommended");
  return { row, standing, headings: rationaleHeadings(template), configJson, lastEvent: lastDecisive(events) };
}

const acceptedFor = (db: D1, set: string, proposal: string, decision: number, heading: string) =>
  db
    .prepare(
      "SELECT COALESCE(MAX(id), 0) AS id FROM report_rationales WHERE set_id = ? AND proposal_id = ? AND decision_id = ? AND heading = ? AND accepted_at IS NOT NULL",
    )
    .bind(set, proposal, decision, heading);

/** Guards every rationale write: the role, an open proposal, the same decision standing, the same configuration and the same latest acceptance. */
function guards(
  ctx: Ctx,
  set: string,
  roles: readonly string[],
  c: Exclude<Awaited<ReturnType<typeof eligible>>, Response>,
  heading: string,
  previous: number,
): D1Statement[] {
  const { db, member } = ctx;
  const id = c.row.id;
  return [
    roleGuard(db, member.fingerprint, set, roles),
    guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND state = 'open' AND lock_state = 'decided')", set, id),
    guard(
      db,
      `(SELECT COALESCE(MAX(id), 0) FROM status_events WHERE set_id = ? AND proposal_id = ? AND event_kind NOT IN (${BESIDE.map(() => "?").join(", ")})) = ?`,
      set,
      id,
      ...BESIDE,
      c.lastEvent,
    ),
    guard(db, "(SELECT config_json FROM sets WHERE id = ?) = ?", set, c.configJson),
    // A declared minority report keeps the words its signers signed (SPEC §5): a declaration landing now refuses the write.
    guard(db, "NOT EXISTS (SELECT 1 FROM minority_reports WHERE set_id = ? AND proposal_id = ?)", set, id),
    guard(
      db,
      "(SELECT COALESCE(MAX(id), 0) FROM report_rationales WHERE set_id = ? AND proposal_id = ? AND decision_id = ? AND heading = ? AND accepted_at IS NOT NULL) = ?",
      set,
      id,
      c.standing.decision.id,
      heading,
      previous,
    ),
  ];
}

/**
 * POST /api/proposal/<n>/rationale {set, decision, revision, heading, expected, text}: anyone with a role in the set supplies a rationale, an
 * alternate or non-voting member included: a draft is a volunteer's text the chair reviews, not a vote, so no seat's authority is needed.
 */
export async function submitRationale(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, decision, revision, expected } = body;
  const heading = oneLine(body["heading"], MAX_HEADING);
  const words = text(body["text"], MAX_TEXT);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !isId(decision, 1) ||
    !isId(revision, 1) ||
    !isId(expected, 0) ||
    heading === undefined ||
    words === undefined
  )
    return bad();
  if (!mayDo(member, set, "comment")) return refuse(403, "forbidden");
  const number = Number(numberText);

  const check = async () => {
    const c = await eligible(ctx, set, number);
    if (c instanceof Response) return c;
    if (decision !== c.standing.decision.id) return refuse(409, "stale-decision");
    if (revision !== c.standing.decision.bound_rev) return refuse(409, "stale-voted-revision");
    if (!c.headings.includes(heading)) return refuse(400, "not-rationale");
    const latest = (await acceptedFor(db, set, c.row.id, decision, heading).first<{ id: number }>())?.id ?? 0;
    if (expected !== latest) return refuse(409, "stale-rationale");
    return c;
  };
  const c = await check();
  if (c instanceof Response) return c;
  const insert = db
    .prepare(
      "INSERT INTO report_rationales (set_id, proposal_id, decision_id, bound_rev, heading, text, submitter_fingerprint, submitter_name, submitted_at, previous_accepted_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(set, c.row.id, decision, revision, heading, words, member.fingerprint, member.name, now, expected === 0 ? null : expected);
  // One waiting submission per person and heading: a new one replaces their last (SPEC §5).
  const replace = db
    .prepare(
      "DELETE FROM report_rationales WHERE set_id = ? AND proposal_id = ? AND decision_id = ? AND heading = ? AND submitter_fingerprint = ? AND accepted_at IS NULL",
    )
    .bind(set, c.row.id, decision, heading, member.fingerprint);
  const statements = [...guards(ctx, set, MAY.comment, c, heading, expected), replace, insert, bump(db, now), readVersion(db)];
  const done = await commitStored(ctx, statements, revisionOnly(ctx)); // unaccepted text is committee-only: the snapshot is unchanged
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, MAY.comment))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  return created({
    id: done.results[statements.indexOf(insert)]?.meta?.last_row_id ?? null,
    number,
    dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"],
  });
}

/**
 * The set's chair answers a waiting submission, sent as {set, id, decision, revision}: accepted as written for the Report, or declined.
 * Both refuse what has been answered already and what was written for another decision or voted revision. A decline is committee-only,
 * so it leaves the snapshot as it is.
 */
async function answerRationale(ctx: Ctx, numberText: string, answer: "accept" | "decline"): Promise<Response> {
  const { db, member, body, now } = ctx;
  const { set, id, decision, revision } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || !isId(id, 1) || !isId(decision, 1) || !isId(revision, 1)) return bad();
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const number = Number(numberText);

  const check = async () => {
    const c = await eligible(ctx, set, number);
    if (c instanceof Response) return c;
    const r = await db
      .prepare(`SELECT ${COLUMNS} FROM report_rationales WHERE id = ? AND set_id = ? AND proposal_id = ?`)
      .bind(id, set, c.row.id)
      .first<Row>();
    if (!r) return refuse(404, "not-found");
    if (r.accepted_at !== null) return refuse(409, "already-accepted");
    if (r.declined_at !== null) return refuse(409, "already-declined");
    if (decision !== c.standing.decision.id || r.decision_id !== decision) return refuse(409, "stale-decision");
    if (revision !== c.standing.decision.bound_rev || r.bound_rev !== revision) return refuse(409, "stale-voted-revision");
    if (!c.headings.includes(r.heading)) return refuse(409, "not-rationale");
    const latest = (await acceptedFor(db, set, c.row.id, decision, r.heading).first<{ id: number }>())?.id ?? 0;
    if (latest === r.id) return refuse(409, "already-accepted"); // accepted since the row was read
    if ((r.previous_accepted_id ?? 0) !== latest) return refuse(409, "stale-rationale");
    return { c, r };
  };
  const checked = await check();
  if (checked instanceof Response) return checked;
  const { c, r } = checked;
  const stored =
    answer === "accept"
      ? db.prepare("UPDATE report_rationales SET acceptor_fingerprint = ?, acceptor_name = ?, accepted_at = ? WHERE id = ?")
      : db.prepare("UPDATE report_rationales SET decliner_fingerprint = ?, decliner_name = ?, declined_at = ? WHERE id = ?");
  const statements = [
    ...guards(ctx, set, ["chair"], c, r.heading, r.previous_accepted_id ?? 0),
    guard(db, "EXISTS (SELECT 1 FROM report_rationales WHERE id = ? AND accepted_at IS NULL AND declined_at IS NULL)", id),
    stored.bind(member.fingerprint, member.name, now, id),
    bump(db, now),
    readVersion(db),
  ];
  const done = answer === "accept" ? await commit(db, statements) : await commitStored(ctx, statements, revisionOnly(ctx));
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  return created({ id, number, dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] });
}

export const acceptRationale = (ctx: Ctx, [numberText]: string[]): Promise<Response> => answerRationale(ctx, numberText!, "accept");
export const declineRationale = (ctx: Ctx, [numberText]: string[]): Promise<Response> => answerRationale(ctx, numberText!, "decline");

/**
 * GET /api/report-rationales?set=&number=: the committee's view of a proposal's rationales, pending and superseded included (SPEC §9, §20).
 * Any current role in the set, in every visibility mode; `private, no-store`; no fingerprint is selected.
 */
export async function readRationales(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const params = new URL(request.url).searchParams;
  const set = params.get("set");
  const number = params.get("number");
  if (!set || !SET_ID.test(set) || !number || !NUMBER.test(number) || [...params].length !== 2) return bad();
  const print = await deps.fingerprint(who.email).catch(() => null);
  if (!print) return refuse(500, "not-configured");
  const { db } = deps;
  const scope = "(SELECT id FROM proposals WHERE set_id = ?2 AND number = ?3)";
  const access = "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2)";
  try {
    // One read transaction holds the role, the decision record and the rationales at the same version.
    const [ctx, setRow, proposal, events, rows, minority] = (await db.batch([
      db
        .prepare(
          "SELECT data_version AS dataVersion, (SELECT role FROM member_roles WHERE fingerprint = ?1 AND set_id = ?2) AS role FROM instance_settings WHERE id = 1",
        )
        .bind(print, set),
      db.prepare(`SELECT config_json FROM sets WHERE id = ?2 AND ${access}`).bind(print, set),
      db
        .prepare(`SELECT id, parent_id, state FROM proposals WHERE set_id = ?2 AND number = ?3 AND ${access}`)
        .bind(print, set, Number(number)),
      db
        .prepare(
          `SELECT id, event_kind, status_id, bound_rev, reconsiders_event_id, target_event_id, tally_json, roll_json FROM status_events WHERE set_id = ?2 AND proposal_id = ${scope} AND ${access} ORDER BY id`,
        )
        .bind(print, set, Number(number)),
      db
        .prepare(`SELECT ${COLUMNS} FROM report_rationales WHERE set_id = ?2 AND proposal_id = ${scope} AND ${access} ORDER BY id`)
        .bind(print, set, Number(number)),
      db
        .prepare(`SELECT 1 AS declared FROM minority_reports WHERE set_id = ?2 AND proposal_id = ${scope} AND ${access}`)
        .bind(print, set, Number(number)),
    ])) as Array<{ results: Array<Record<string, unknown>> }>;
    const auth = ctx?.results[0] as { role: string | null; dataVersion: number } | undefined;
    if (!auth?.role) return refuse(403, "forbidden");
    const p = proposal?.results[0] as { id: string; parent_id: string | null; state: string } | undefined;
    const configJson = setRow?.results[0]?.["config_json"];
    if (!p || typeof configJson !== "string") return refuse(404, "not-found");
    const config = JSON.parse(configJson) as { statuses: StatusConfig[]; template?: TemplateEntry[] };
    const headings = rationaleHeadings(config.template ?? []);
    // A declared minority report takes no rationale, and none it had counts (the Report prints its signed words).
    const standing = minority?.results.length ? null : standingOf(events!.results as unknown as Event[], config.statuses);
    const list = rows!.results as unknown as Row[];
    const current = currentAccepted(list);
    const open = p.parent_id === null && p.state === "open" && standing?.inPackage === true ? standing.decision : null;
    const rationales: RationaleRecord[] = list.map((r) => ({
      id: String(r.id),
      heading: r.heading,
      text: r.text,
      decision: String(r.decision_id),
      revision: r.bound_rev,
      submittedBy: r.submitter_name,
      submittedAt: r.submitted_at,
      ...(r.previous_accepted_id !== null && { replaces: String(r.previous_accepted_id) }),
      ...(r.acceptor_name !== null && { acceptedBy: r.acceptor_name }),
      ...(r.accepted_at !== null && { acceptedAt: r.accepted_at }),
      ...(r.decliner_name !== null && { declinedBy: r.decliner_name }),
      ...(r.declined_at !== null && { declinedAt: r.declined_at }),
      state: stateOf(r, standing, headings, current),
    }));
    return Response.json(
      {
        dataVersion: auth.dataVersion,
        decision: open ? String(open.id) : null,
        revision: open?.bound_rev ?? null,
        headings: open ? headings : [],
        current: open ? Object.fromEntries(headings.map((h) => [h, String(current.get(`${open.id}/${h}`) ?? 0)])) : {},
        canSubmit: open !== null && (MAY.comment as readonly string[]).includes(auth.role),
        canAccept: open !== null && auth.role === "chair",
        rationales,
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  } catch {
    return refuse(503, "unavailable");
  }
}
