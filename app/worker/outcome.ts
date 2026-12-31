// POST /api/admin/outcome {set, number, event, note}: an instance admin adds or puts right what became of a proposal its cycle closed (SPEC §19).
// `event` is what the outcome was read as: the close, or the latest outcome recorded on it since. The close's own note stays as written.
import { MAX_NOTE } from "../core/newTerm";
import { adminGuard, lost } from "./admin";
import { refuse } from "./read";
import { badDate, callerDay } from "./status";
import { SET_ID, bump, commit, created, guard, oneLine, readVersion, type Ctx } from "./writeKit";

/** The proposal's latest close or outcome: a later one of either makes a form opened before it stale. */
const LATEST =
  "(SELECT MAX(id) FROM status_events e WHERE e.set_id = p.set_id AND e.proposal_id = p.id AND e.event_kind IN ('cycle-closed', 'outcome'))";

export async function outcome({ db, member, body, now }: Ctx): Promise<Response> {
  const { set, number, event } = body;
  const note = oneLine(body["note"], MAX_NOTE)?.trim();
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(number) || !Number.isSafeInteger(event) || !note)
    return refuse(400, "bad-request");
  const date = callerDay(body["date"], now);
  if (date === undefined) return badDate();

  const check = async (): Promise<Response | string> => {
    const row = await db
      .prepare(`SELECT p.id, p.state, ${LATEST} AS latest FROM proposals p WHERE p.set_id = ? AND p.number = ?`)
      .bind(set, number)
      .first<{ id: string; state: string; latest: number | null }>();
    if (!row) return refuse(404, "not-found");
    if (row.state !== "cycle-closed") return refuse(409, "not-closed");
    return row.latest === event ? row.id : refuse(409, "stale-correction");
  };
  const id = await check();
  if (id instanceof Response) return id;
  const done = await commit(db, [
    adminGuard(db, member.fingerprint),
    guard(
      db,
      `EXISTS (SELECT 1 FROM proposals p WHERE p.set_id = ? AND p.id = ? AND p.state = 'cycle-closed' AND ${LATEST} = ?)`,
      set,
      id,
      event,
    ),
    db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, target_event_id, recorder_fingerprint, recorder_name, recorded_date, note, created_at) SELECT set_id, id, status_id, 'outcome', (SELECT MAX(id) FROM status_events c WHERE c.set_id = p.set_id AND c.proposal_id = p.id AND c.event_kind = 'cycle-closed'), ?, ?, ?, ?, ? FROM proposals p WHERE set_id = ? AND id = ?",
      )
      .bind(member.fingerprint, member.name, date, note, now, set, id),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) {
    const refused = await lost(db, member.fingerprint);
    const again = refused.status === 403 ? refused : await check();
    return again instanceof Response ? again : refused;
  }
  return created({ id, number, dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] ?? null });
}
