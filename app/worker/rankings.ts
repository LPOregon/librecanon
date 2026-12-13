// Member rankings (SPEC §5 Report order, §20): POST /api/rankings replaces the caller's own, GET /api/rankings?set= reads the committee's.
// Advisory and committee-only: no data_version bump, nothing in the snapshot, an edition or the archive, and no fingerprint in a response.
import { isReportId } from "../core/setConfig";
import type { Ranking } from "../core/ranking";
import { privately, refuse, type ReadDeps } from "./read";
import { MAY, SET_ID, commit, created, mayDo, roleGuard, roleStill, type Ctx } from "./writeKit";

/** A member or chair replaces their own ranking; the role is re-checked in the same batch as the write. */
export async function saveRanking({ db, member, body, now }: Ctx) {
  const { set, order, out } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || !Array.isArray(order) || !Array.isArray(out) || order.length + out.length > 500)
    return refuse(400, "bad-request");
  const ids = [...order, ...out];
  if (!ids.every(isReportId) || new Set(ids).size !== ids.length) return refuse(400, "bad-request");
  if (!mayDo(member, set, "propose")) return refuse(403, "forbidden");
  const result = await commit(db, [
    roleGuard(db, member.fingerprint, set, MAY.propose),
    db
      .prepare(
        `INSERT INTO rankings (set_id,fingerprint,ranked,left_out,updated_at) VALUES (?,?,?,?,?)
ON CONFLICT(set_id,fingerprint) DO UPDATE SET ranked=excluded.ranked,left_out=excluded.left_out,updated_at=excluded.updated_at`,
      )
      .bind(set, member.fingerprint, JSON.stringify(order), JSON.stringify(out), now),
  ]);
  if (result.conflict)
    return (await roleStill(db, member.fingerprint, set, MAY.propose)) ? refuse(409, "conflict") : refuse(403, "forbidden");
  return created({});
}

/** Any role in the set, or an admin: the voting members' rankings by name, and the caller's own lists. */
export async function readRankings(request: Request, deps: ReadDeps) {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const params = new URL(request.url).searchParams;
  const set = params.get("set");
  if (!set || !SET_ID.test(set) || [...params].length !== 1) return refuse(400, "bad-request");
  const print = await deps.fingerprint(who.email).catch(() => null);
  if (!print) return refuse(500, "not-configured");
  const access =
    "(EXISTS (SELECT 1 FROM members WHERE fingerprint=?1 AND admin=1) OR EXISTS (SELECT 1 FROM member_roles WHERE fingerprint=?1 AND set_id=?2))";
  try {
    const { db } = deps;
    const [scope, list] = (await db.batch([
      db.prepare(`SELECT ${access} AS allowed, EXISTS(SELECT 1 FROM sets WHERE id=?2) AS known`).bind(print, set),
      db
        .prepare(
          `SELECT m.name,r.ranked,r.left_out,r.fingerprint=?1 AS mine
FROM rankings r JOIN members m USING(fingerprint) JOIN member_roles v USING(set_id,fingerprint)
WHERE r.set_id=?2 AND v.role IN ('member','chair') AND ${access} ORDER BY m.name,m.rowid`,
        )
        .bind(print, set),
    ])) as [
      { results: { allowed: number; known: number }[] },
      { results: { name: string; ranked: string; left_out: string; mine: number }[] },
    ];
    if (!scope.results[0]?.allowed) return refuse(403, "forbidden");
    if (!scope.results[0].known) return refuse(404, "not-found");
    let mine: Omit<Ranking, "name"> | null = null;
    const rankings = list.results.map((row) => {
      const vote = { order: JSON.parse(row.ranked), out: JSON.parse(row.left_out) };
      if (row.mine) mine = vote;
      return { name: row.name, ...vote };
    });
    return privately(Response.json({ rankings, mine }));
  } catch {
    return refuse(503, "unavailable");
  }
}
