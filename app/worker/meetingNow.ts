// The item before the committee (SPEC §5, §20): POST /api/meeting, the chair's echo of where their meeting is; GET /api/meeting?set=, for the set's people.
// Outside the record: no data_version bump, nothing in the snapshot, an edition or the archive.
import { isReportId } from "../core/setConfig";
import { privately, refuse, type ReadDeps } from "./read";
import { SET_ID, commit, created, guard, roleGuard, roleStill, type Ctx } from "./writeKit";

const CHAIR = ["chair"] as const;
/** A chair who shut the laptop without ending the meeting stops showing by itself. */
const SHOWN_FOR = 12 * 60 * 60 * 1000;

export async function setMeetingItem({ db, member, body, now }: Ctx) {
  const { set, item } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || !(item === null || isReportId(item))) return refuse(400, "bad-request");
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  // A draft's "~" id is no report id, so only a filed proposal gets here.
  const filed = "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ?)";
  const result = await commit(db, [
    roleGuard(db, member.fingerprint, set, CHAIR),
    ...(item === null
      ? [db.prepare("DELETE FROM meeting_now WHERE set_id = ?").bind(set)]
      : [
          guard(db, filed, set, item),
          db
            .prepare(
              `INSERT INTO meeting_now (set_id,proposal_id,updated_at) VALUES (?,?,?)
ON CONFLICT(set_id) DO UPDATE SET proposal_id=excluded.proposal_id,updated_at=excluded.updated_at`,
            )
            .bind(set, item, now),
        ]),
  ]);
  if (result.conflict) return (await roleStill(db, member.fingerprint, set, CHAIR)) ? refuse(404, "not-found") : refuse(403, "forbidden");
  return created({});
}

/** Any role in the set, or an admin, on every visibility: never the public. */
export async function readMeetingItem(request: Request, deps: ReadDeps) {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const params = new URL(request.url).searchParams;
  const set = params.get("set");
  if (!set || !SET_ID.test(set) || [...params].length !== 1) return refuse(400, "bad-request");
  const print = await deps.fingerprint(who.email).catch(() => null);
  if (!print) return refuse(500, "not-configured");
  const since = new Date(Date.parse(deps.now?.() ?? new Date().toISOString()) - SHOWN_FOR).toISOString();
  try {
    const row = await deps.db
      .prepare(
        `SELECT (EXISTS (SELECT 1 FROM members WHERE fingerprint=?1 AND admin=1)
  OR EXISTS (SELECT 1 FROM member_roles WHERE fingerprint=?1 AND set_id=?2)) AS allowed,
  EXISTS (SELECT 1 FROM sets WHERE id=?2) AS known,
  (SELECT proposal_id FROM meeting_now WHERE set_id=?2 AND updated_at>?3) AS item,
  CASE WHEN EXISTS (SELECT 1 FROM meeting_now WHERE set_id=?2 AND updated_at>?3)
    THEN (SELECT id FROM status_events WHERE +set_id=?2 ORDER BY id DESC LIMIT 1) END AS last`,
      )
      .bind(print, set, since)
      .first<{ allowed: number; known: number; item: string | null; last: number | null }>();
    if (!row?.allowed) return refuse(403, "forbidden");
    if (!row.known) return refuse(404, "not-found");
    // `last`: the bar stays on an item once it is decided, so only a newer event tells a reader to read the record again. The `+` keeps the
    // query on the ids from the newest down, one row where the set is the busy one, and off the index that holds all of the set's.
    return privately(Response.json(row.item === null ? {} : { item: row.item, last: row.last ?? 0 }));
  } catch {
    return refuse(503, "unavailable");
  }
}
