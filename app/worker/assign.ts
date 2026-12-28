// POST /api/proposal/<number>/assign: the chair gives an open proposal whose author no longer votes on the committee to someone who
// does (SPEC §5). Only whose it is changes: not its number, wording, status, lock or discussion.
import { PROPOSER_VOTES } from "./passageIdeas";
import { refuse } from "./read";
import { badDate, decisionDate } from "./status";
import { NOT_DECLARED, SET_ID, bump, commit, created, guard, isDeclared, readVersion, roleGuard, roleStill, type Ctx } from "./writeKit";

type Row = {
  id: string;
  state: string;
  status_id: string;
  proposer_fingerprint: string | null;
  proposer_name: string;
  present: number;
};
const CHAIR = ["chair"] as const;

export async function assign({ db, member, body, now }: Ctx, [numberText]: string[]): Promise<Response> {
  const { set, to } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(to) || (to as number) < 1) return refuse(400, "bad-request");
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  const date = decisionDate(body["date"], now);
  if (date === undefined) return badDate();

  const check = async (): Promise<Response | { row: Row; target: { fingerprint: string; name: string } }> => {
    const row = await db
      .prepare(
        `SELECT p.id, p.state, p.status_id, p.proposer_fingerprint, p.proposer_name, ${PROPOSER_VOTES} AS present FROM proposals p WHERE p.set_id = ? AND p.number = ?`,
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found");
    if (row.state !== "open") return refuse(409, "closed");
    if (row.present === 1) return refuse(409, "author-present");
    // Whoever wrote a declared report can take every signature off it: that is not handed on.
    if (await isDeclared(db, set, row.id)) return refuse(409, "minority-report");
    const target = await db
      .prepare(
        "SELECT m.fingerprint, m.name FROM members m JOIN member_roles r ON r.fingerprint = m.fingerprint WHERE m.id = ? AND r.set_id = ? AND r.role IN ('member', 'chair')",
      )
      .bind(to, set)
      .first<{ fingerprint: string; name: string }>();
    return target ? { row, target } : refuse(409, "not-a-member");
  };

  const first = await check();
  if (first instanceof Response) return first;
  const { row, target } = first;
  const done = await commit(db, [
    roleGuard(db, member.fingerprint, set, CHAIR),
    guard(
      db,
      `EXISTS (SELECT 1 FROM proposals p WHERE p.set_id = ? AND p.id = ? AND p.state = 'open' AND p.status_id = ? AND p.proposer_fingerprint IS ? AND NOT ${PROPOSER_VOTES})`,
      set,
      row.id,
      row.status_id,
      row.proposer_fingerprint,
    ),
    guard(db, `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND ${NOT_DECLARED})`, set, row.id),
    roleGuard(db, target.fingerprint, set, ["member", "chair"]),
    // The filing key was the first author's: a resend of theirs must not find the proposal as the new author's.
    db
      .prepare(
        "UPDATE proposals SET proposer_fingerprint = ?, proposer_name = ?, filing_key_hash = NULL, filing_body_hash = NULL, updated_at = ? WHERE set_id = ? AND id = ?",
      )
      .bind(target.fingerprint, target.name, now, set, row.id),
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_fingerprint, recorder_name, recorded_date, note, created_at) VALUES (?, ?, ?, 'assigned', ?, ?, ?, ?, ?)",
      )
      .bind(set, row.id, row.status_id, member.fingerprint, member.name, date, `From ${row.proposer_name} to ${target.name}`, now),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, CHAIR))) return refuse(403, "forbidden");
    const again = await check();
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  return created({ dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] });
}
